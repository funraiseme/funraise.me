#!/usr/bin/env bash
set -euo pipefail
# shellcheck source=ci/staging.sh
source ci/staging.sh
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
cd "$scratch"
mkdir infra
GITHUB_REF=refs/heads/main
GITHUB_REPOSITORY=funraiseme/funraise.me
GITHUB_SHA=revision
GITHUB_RUN_ID=1
GITHUB_RUN_ATTEMPT=1
GITHUB_STEP_SUMMARY=summary
GITHUB_OUTPUT=output
AWS_REGION=us-west-2
EDGE_READY=true
CF_TOKEN=synthetic
CONFIG='{"environment":"staging","account_id":"123456789012","region":"us-west-2",
"bucket":"sandbox-state","cloudflare":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
"repositories":{"api":"api","web":"web","worker":"worker","migrate":"migrate"},
"api_origin":"https://api.example.test","web_origin":"https://public.example.test",
"web_upstream":"https://web.example.test","network":{},"parameters":{},
"email_from":"test@example.test","ses_identity":"example.test","alarm_topic_arn":"alerts"}'
OPERATION=deploy
CONFIRMATION="deploy staging"
ROLLBACK=''
validate

reject() {
  if ( "$@" ) >/dev/null 2>&1; then echo "Unexpected success: $1" >&2; exit 1; fi
}
CONFIRMATION=invalid reject validate
CONFIG=$(jq '.environment="production"' <<< "$CONFIG") reject validate
CONFIG=$(jq 'del(.repositories.migrate)' <<< "$CONFIG") reject validate
CONFIG=$(jq '.repositories.api=.repositories.web' <<< "$CONFIG") reject validate
CONFIG=$(jq '.web_upstream=.web_origin' <<< "$CONFIG") reject validate
GITHUB_REF=refs/heads/topic reject validate
OPERATION=rollback CONFIRMATION="rollback staging" reject validate
gh() {
  if [[ $2 == */commits/main ]]; then echo revision
  else echo '{"workflow_runs":[{"head_sha":"revision","conclusion":"success"}]}'; fi
}
check
GITHUB_SHA=stale reject check

plan() {
  jq -n --arg type "$1" --arg index "$2" --argjson actions "$3" \
    '{resource_changes:[{mode:"managed",$type,$index,change:{$actions}}]}'
}
plan aws_ecs_task_definition migrate '["delete","create"]' | guard_plan migrate
plan aws_ecs_task_definition worker '["delete","create"]' | reject guard_plan migrate
plan aws_ecs_service api '["delete"]' | reject guard_plan services
plan aws_ecs_service api '["create"]' | reject guard_plan bootstrap
plan aws_iam_role worker '["update"]' | reject guard_plan services
plan aws_ecs_service api '["update"]' | guard_plan services
recovery_filter() {
  plan aws_cloudwatch_log_metric_filter "${2:-heartbeat}" "$1" | jq '.resource_changes[0].name="payment_recovery"'
}
recovery_filter '["create"]' | guard_plan services
recovery_filter '["create"]' statement | guard_plan services
recovery_filter '["update"]' statement | guard_plan services
recovery_filter '["delete"]' statement | reject guard_plan services
recovery_filter '["create"]' unknown | reject guard_plan services
recovery_filter '["update"]' | reject guard_plan migrate
recovery_filter '["delete"]' | reject guard_plan services
plan aws_cloudwatch_log_metric_filter heartbeat '["create"]' | reject guard_plan services

revisions='{"api":"api:2","web":"web:2","worker":"worker:2"}'
services=$(jq -n --argjson e "$revisions" '{failures:[],services:[$e|to_entries[]|
  {serviceName:.key,taskDefinition:.value,runningCount:1,desiredCount:1,deployments:[{rolloutState:"COMPLETED"}]}]}')
verify_services "$revisions" <<< "$services"
jq '.services[0].taskDefinition="api:1"' <<< "$services" | reject verify_services "$revisions"
jq 'del(.services[1])' <<< "$services" | reject verify_services "$revisions"

aws() {
  case "$1 $2" in
    "ecr get-login-password") echo synthetic ;;
    "s3api put-object")
      if [[ $* == *staging/verified/* ]]; then touch verified; else cp release.json saved.json; fi ;;
    "s3api head-object") [[ -f verified ]] || exit 1 ;;
    "s3api get-object") cp saved.json release.json ;;
    "ecs run-task") echo migration >> events; echo '{"tasks":[{"taskArn":"task"}],"failures":[]}' ;;
    "ecs wait") echo waited >> events ;;
    "ecs describe-tasks") jq -n --argjson code "${EXIT_CODE:-0}" \
      '{tasks:[{stopCode:"EssentialContainerExited",containers:[{name:"migrate",exitCode:$code}]}]}' ;;
    "ecs describe-services") echo "$services" ;;
    *) return 1 ;;
  esac
}
docker() {
  if [[ $1 == login ]]; then cat >/dev/null
  else jq -n '{"containerimage.digest":("sha256:"+("a"*64))}' > build.json; fi
}
bun() { echo 'export default {}' > edge.js; }
tofu() {
  case "$2" in
    init) ;;
    plan)
      if [[ $(jq -r .web.digest <<< "$TF_VAR_images") == old ]]; then
        [[ ${*: -1} == '-target=aws_ecs_task_definition.task["migrate"]' ]] || exit 1
      else
        [[ $* != *-target=* ]] || exit 1
      fi
      echo "$TF_VAR_enable_services $(jq -r .web.digest <<< "$TF_VAR_images")" >> events ;;
    show) echo '{"resource_changes":[]}' ;;
    apply) echo applied >> events ;;
    output)
      case "$4" in
        migration_task) echo '{"cluster":"cluster","task_definition":"migrate","network_configuration":{}}' ;;
        deployed_images) jq '.images | .web.digest="old"' saved.json ;;
        service_revisions) echo "$revisions" ;;
        *) return 1 ;;
      esac ;;
    *) return 1 ;;
  esac
}
curl() {
  case "$*" in
    *funraise-edge-staging*) echo '{"success":true}' ;;
    *public.example.test/api/v1/me) echo "Cache-Control: private, no-store" > headers.txt
      echo '{"preview":false,"user":null}' ;;
    *public.example.test/) echo 200 ;;
    *) return 1 ;;
  esac
}
publish
MANIFEST=$(cut -d= -f2 output)
verify_release
echo changed >> release.json
reject verify_release
OPERATION=rollback ROLLBACK=$MANIFEST reject promote
EDGE_READY=false reject promote
AWS_REGION=us-east-1 reject promote
for mode in bootstrap deploy rollback; do
  OPERATION=$mode
  CONFIRMATION="$mode staging"
  if [[ $mode == rollback ]]; then ROLLBACK=$MANIFEST; fi
  validate
  : > events
  promote
  edge
  case $mode in
    bootstrap) grep -q '^false sha256:' events ;;
    deploy) grep -q '^true old' events ;;
    rollback) [[ $(wc -l < events) -eq 2 ]] ;;
  esac
  if [[ $mode != rollback ]]; then
    [[ $(sed -n '2,5p' events | cut -d' ' -f1) == $'applied\nmigration\nwaited\ntrue' ]]
  fi
done
OPERATION=deploy
ROLLBACK=''
: > events
# Start a separate shell context with errexit active for this expected failure.
set +e
( set -e; EXIT_CODE=1 promote ) > failure.log 2>&1
result=$?
set -e
[[ $result != 0 && $(tail -1 events) == waited ]]
grep -q 'migration failed' failure.log
echo "Staging release tests passed"
