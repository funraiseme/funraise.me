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
"web_upstream":"https://web.example.test",
"network":{"private_subnets":["subnet-a","subnet-b"],
"security_groups":{"api":"sg-a","worker":"sg-b","migrate":"sg-c","web":"sg-d"},
"target_groups":{"api":"arn:aws:elasticloadbalancing:us-west-2:123456789012:targetgroup/api/1",
"web":"arn:aws:elasticloadbalancing:us-west-2:123456789012:targetgroup/web/2"}},
"parameters":{"database_url":"/db","migration_database_url":"/migrate","valkey_url":"/queue",
"braintree_sandbox_merchant_id":"/merchant","braintree_sandbox_private_key":"/key","braintree_sandbox_public_key":"/public"},
"email_from":"test@example.test","ses_identity":"example.test","alarm_topic_arn":"arn:aws:sns:us-west-2:123456789012:alerts"}'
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
CONFIG=$(jq '.network.private_subnets=["subnet-a","subnet-a"]' <<< "$CONFIG") reject validate
CONFIG=$(jq 'del(.network.security_groups.worker)' <<< "$CONFIG") reject validate
CONFIG=$(jq '.parameters.database_url=.parameters.migration_database_url' <<< "$CONFIG") reject validate
CONFIG=$(jq '.parameters.valkey_url="inline"' <<< "$CONFIG") reject validate
GITHUB_REF=refs/heads/topic reject validate
OPERATION=rollback CONFIRMATION="rollback staging" reject validate
gh() {
  if [[ $2 == --hostname ]]; then staging_fixture "$@"
  elif [[ $2 == */commits/main ]]; then echo revision
  else echo '{"workflow_runs":[{"head_sha":"revision","conclusion":"success"}]}'; fi
}
check
GITHUB_SHA=stale reject check

# Exercise the same entry point as an operator without contacting GitHub.
(
  fixture=$CONFIG
  staging_fixture() {
    [[ "$1 $2 $3 $4 $5" == "api --hostname github.com --method GET" &&
      $6 == repos/funraiseme/funraise.me/* && $# == 6 ]] || return 1
    echo 'private-diagnostic' >&2
    if [[ $6 == */"${missing:-none}" ]]; then return 1; fi
    case "$6" in
      */actions/workflows/staging.yml) jq -n --arg state "${workflow:-active}" '{$state}' ;;
      */environments/staging)
        echo '{"name":"staging","deployment_branch_policy":{"custom_branch_policies":true},
          "protection_rules":[{"type":"required_reviewers","reviewers":[{}]}]}' |
          jq "if ${unprotected:-false} then .protection_rules=[] else . end" ;;
      */environments/staging/deployment-branch-policies)
        jq -n --arg type "${policy:-branch}" '{total_count:1,branch_policies:[{name:"main",$type}]}' ;;
      */environments/staging/variables/STAGING_CONFIG) jq -n --arg value "$fixture" '{$value}' ;;
      */environments/staging/variables/STAGING_ROLE)
        jq -n --arg value "${identity:-arn:aws:iam::123456789012:role/staging-private}" '{$value}' ;;
      */environments/staging/secrets/STAGING_CF_TOKEN) echo '{"name":"STAGING_CF_TOKEN"}' ;;
      *) return 1 ;;
    esac
  }
  preflight > result 2>&1
  [[ $(cat result) == "Staging GitHub preflight passed" ]]
  expect_refusal() {
    if ( preflight ) > result 2>&1; then echo "Unexpected staging preflight success" >&2; exit 1; fi
    grep -q "^Staging refused: $1" result
    if grep -Eq 'private|example.test|123456789012|sandbox-state' result; then exit 1; fi
  }
  workflow=disabled_manually expect_refusal "staging workflow"
  missing=staging expect_refusal "missing or inaccessible staging environment"
  unprotected=true expect_refusal "missing or inaccessible staging environment"
  policy=tag expect_refusal "require a single"
  missing=STAGING_CONFIG expect_refusal "missing or inaccessible STAGING_CONFIG"
  fixture='private-malformed' expect_refusal "invalid STAGING_CONFIG"
  fixture="$CONFIG $CONFIG" expect_refusal "invalid STAGING_CONFIG"
  fixture=$(jq '.region="private-region"' <<< "$CONFIG") expect_refusal "invalid STAGING_CONFIG"
  missing=STAGING_ROLE expect_refusal "missing or inaccessible STAGING_ROLE"
  identity=arn:aws:iam::123456789010:role/private expect_refusal "invalid STAGING_ROLE"
  missing=STAGING_CF_TOKEN expect_refusal "missing or inaccessible STAGING_CF_TOKEN"
)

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
recovery_filter '["create"]' processor | guard_plan services
recovery_filter '["update"]' statement | guard_plan services
recovery_filter '["delete"]' statement | reject guard_plan services
recovery_filter '["create"]' unknown | reject guard_plan services
recovery_filter '["update"]' | reject guard_plan migrate
recovery_filter '["delete"]' | reject guard_plan services
plan aws_cloudwatch_log_metric_filter heartbeat '["create"]' | reject guard_plan services

operations_change() {
  plan "$1" "$2" "$3" | jq --arg name "$4" '.resource_changes[0] |= (.name=$name | if .index=="0" then .index=0 else . end)'
}
operations_change aws_cloudwatch_dashboard 0 '["create"]' operations | guard_plan services
operations_change aws_cloudwatch_dashboard 0 '["delete"]' operations | reject guard_plan services
operations_change aws_cloudwatch_dashboard 0 '["create"]' unknown | reject guard_plan services
operations_change aws_cloudwatch_log_metric_filter 0 '["update"]' queue | guard_plan services
operations_change aws_cloudwatch_log_metric_filter 0 '["create"]' queue | reject guard_plan migrate
for signal in jobs notices vault verified; do
  operations_change aws_cloudwatch_log_metric_filter "$signal" '["create"]' worker_events | guard_plan services
done
operations_change aws_cloudwatch_log_metric_filter unknown '["create"]' worker_events | reject guard_plan services
plan aws_sesv2_configuration_set transactional '["update"]' | reject guard_plan services

revisions='{"funraise-staging-api":"api:2","funraise-staging-web":"web:2","funraise-staging-worker":"worker:2"}'
fixture_dir=$PWD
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
    "s3api head-object") [[ -f $fixture_dir/verified ]] || exit 1 ;;
    "s3api get-object") cp "$fixture_dir/saved.json" release.json ;;
    "ecr batch-get-image")
      jq -n --arg digest "${!#}" --arg missing "${missing_image:-}"         '{failures:[],images: (if $missing=="" then [{imageId:{imageDigest:($digest|split("=")[1])}}] else [] end)}' ;;
    "ecs describe-task-definition")
      local revision=${!#}
      jq -n --arg rev "$revision" --arg role "${revision%:*}" --arg changed "${wrong_image:-}"         '{taskDefinition:{taskDefinitionArn:$rev,status:"ACTIVE",containerDefinitions:[{name:$role,
          image:("123456789012.dkr.ecr.us-west-2.amazonaws.com/"+$role+"@sha256:"+("a"*64)+$changed),
          environment:[{name:"FUNRAISE_PREVIEW",value:"0"}]}]}}' ;;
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
  local url=${!#}
  if [[ $* == *funraise-edge-staging* ]]; then echo '{"success":true}'; return; fi
  echo "X-Funraise-Release: ${edge_version:-$MANIFEST}" > headers.txt
  echo "Cache-Control: ${cache_mode:-private, no-store}" >> headers.txt
  case "$url" in
    *public.example.test/api/v1/me) echo "{\"preview\":${preview_mode:-false},\"user\":null}" > response ;;
    *public.example.test/api/v1/accounting) echo "{\"petitions\":[],\"accounting\":{\"currency\":\"${currency:-USD}\",\"settledCents\":\"20\",\"feesCents\":\"0\",\"refundsCents\":\"0\",\"disputesCents\":\"0\",\"payoutsCents\":\"0\",\"balanceCents\":\"20\"}}" > response ;;
    *public.example.test/api/v1/admin/audit) echo "${admin_status:-401}";return ;;
    *public.example.test/es) echo '<main lang="es">' > response ;;
    *public.example.test/) echo '<main>' > response ;;
    *) return 1 ;;
  esac
  echo 200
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
inspect_release acceptance
inspect_release rollback-check
missing_image=yes reject inspect_release rollback-check
wrong_image=stale reject inspect_release acceptance
cache_mode=public reject inspect_release acceptance
preview_mode=true reject inspect_release acceptance
admin_status=200 reject inspect_release acceptance
currency=EUR reject inspect_release acceptance
edge_version=other reject inspect_release acceptance
missing_image=yes reject promote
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
