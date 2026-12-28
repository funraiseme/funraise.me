#!/usr/bin/env bash
set -euo pipefail
fail() { echo "Staging refused: $*" >&2; exit 1; }

validate() {
  [[ $GITHUB_REF == refs/heads/main && $GITHUB_REPOSITORY == funraiseme/funraise.me &&
     $CONFIRMATION == "$OPERATION staging" ]] || fail "wrong target or confirmation"
  case "$OPERATION" in
    bootstrap|deploy) [[ -z $ROLLBACK ]] || fail "unexpected rollback manifest" ;;
    rollback) [[ $ROLLBACK =~ ^[a-f0-9]{64}$ ]] || fail "invalid rollback manifest" ;;
    *) fail "unknown operation" ;;
  esac
  jq -e '
    .environment == "staging" and (.account_id | test("^[0-9]{12}$")) and
    (.region | test("^[a-z]+-[a-z]+-[0-9]+$")) and
    (.bucket | test("^[a-z0-9][a-z0-9-]{2,62}$")) and
    (.cloudflare | test("^[a-f0-9]{32}$")) and
    ([.api_origin,.web_origin,.web_upstream] | (unique|length)==3 and
      all(.[]; test("^https://[a-z0-9.-]+$"))) and
    (.repositories | keys == ["api","migrate","web","worker"] and
      ([ .[] ] | unique | length)==4 and all(.[]; test("^[a-z0-9][a-z0-9._/-]+$"))) and
    ([.network,.email_from,.ses_identity,.alarm_topic_arn,.parameters] | all(.[]; . != null))
  ' <<< "$CONFIG" >/dev/null || fail "invalid STAGING_CONFIG"
  bucket=$(jq -r .bucket <<< "$CONFIG")
  api=$(jq -r .api_origin <<< "$CONFIG")
  account=$(jq -r .account_id <<< "$CONFIG")
}

check() {
  [[ $(gh api "repos/$GITHUB_REPOSITORY/commits/main" --jq .sha) == "$GITHUB_SHA" ]] ||
    fail "stale revision"
  gh api "repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs?event=push&branch=main&head_sha=$GITHUB_SHA&per_page=1" |
    jq -e --arg sha "$GITHUB_SHA" '.workflow_runs[0] | .head_sha==$sha and .conclusion=="success"' >/dev/null ||
    fail "main CI has not passed"
}

publish() {
  if [[ $OPERATION == rollback ]]; then
    echo "manifest=$ROLLBACK" >> "$GITHUB_OUTPUT"
    return
  fi
  local registry="$account.dkr.ecr.$AWS_REGION.amazonaws.com" target repository image digest
  aws ecr get-login-password | docker login --username AWS --password-stdin "$registry"
  echo '{}' > images.json
  for target in api worker migrate web; do
    repository=$(jq -r --arg t "$target" '.repositories[$t]' <<< "$CONFIG")
    image="$registry/$repository:$GITHUB_SHA-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
    docker buildx build --platform linux/arm64 --push --metadata-file build.json \
      --target "$target" --build-arg "API_ORIGIN=$api" -t "$image" .
    digest=$(jq -er '."containerimage.digest" | select(test("^sha256:[a-f0-9]{64}$"))' build.json)
    jq --arg t "$target" --arg repository "$repository" --arg digest "$digest" \
      '.[$t]={$repository,$digest}' images.json > updated.json
    mv updated.json images.json
  done
  bun build cloudflare-worker/index.ts --target browser --outfile edge.js
  jq --rawfile edge edge.js --arg api "$api" --arg sha "$GITHUB_SHA" \
    '{images:.,$edge,$api,$sha}' images.json > release.json
  local hash
  hash=$(sha256sum release.json | cut -d' ' -f1)
  aws s3api put-object --bucket "$bucket" --key "staging/releases/$hash.json" \
    --if-none-match '*' --body release.json
  echo "manifest=$hash" >> "$GITHUB_OUTPUT"
  echo "Candidate $GITHUB_SHA manifest $hash" >> "$GITHUB_STEP_SUMMARY"
}

verify_release() {
  [[ $MANIFEST =~ ^[a-f0-9]{64}$ ]] || fail "invalid manifest"
  [[ $(sha256sum release.json | cut -d' ' -f1) == "$MANIFEST" ]] || fail "manifest checksum"
  jq -e --argjson cfg "$CONFIG" --arg sha "$GITHUB_SHA" --arg op "$OPERATION" '
    .api==$cfg.api_origin and (.edge|length>0) and
    (if $op=="rollback" then true else .sha==$sha end) and
    (.images | map_values(.repository))==$cfg.repositories and
    all(.images[]; .digest | test("^sha256:[a-f0-9]{64}$"))
  ' release.json >/dev/null || fail "manifest does not match staging"
  [[ $OPERATION != rollback || $ROLLBACK == "$MANIFEST" ]] || fail "rollback mismatch"
}

guard_plan() {
  jq -e --arg phase "$1" '
    [.resource_changes[]? | select(.mode=="managed" and .change.actions!=["no-op"])] |
    all(.[];
      if $phase=="bootstrap" then .change.actions==["create"] and .type!="aws_ecs_service"
      elif .type=="aws_ecs_task_definition" then
        (.change.actions|index("create")!=null) and
        (if $phase=="migrate" then .index=="migrate" else .index!="migrate" end)
      elif $phase=="services" then
        (.type=="aws_ecs_service" or .type=="aws_cloudwatch_metric_alarm" or
          (.type=="aws_cloudwatch_log_metric_filter" and .name=="payment_recovery" and
            (.index=="failure" or .index=="backlog" or .index=="heartbeat" or .index=="statement"))) and
        (.change.actions==["create"] or .change.actions==["update"])
      else false end)
  ' >/dev/null || fail "unexpected infrastructure change during $1"
}

apply_plan() {
  local phase=$1
  shift
  tofu -chdir=infra plan -input=false -out=release.tfplan "$@"
  tofu -chdir=infra show -json release.tfplan | guard_plan "$phase"
  tofu -chdir=infra apply -input=false release.tfplan
}

verify_services() {
  jq -e --argjson expected "$1" '
    .failures==[] and (.services|length)==3 and
    ([.services[].serviceName]|sort)==($expected|keys) and
    all(.services[]; .taskDefinition==$expected[.serviceName] and .runningCount==.desiredCount
      and .desiredCount>0 and (.deployments|length)==1 and .deployments[0].rolloutState=="COMPLETED")
  ' >/dev/null || fail "unexpected ECS revision, rollback or incomplete rollout"
}

stop_task() {
  aws ecs stop-task --cluster "$cluster" --task "$task" --reason "Staging deploy interrupted" >/dev/null &&
    aws ecs wait tasks-stopped --cluster "$cluster" --tasks "$task" ||
    echo "Check ECS manually. Could not confirm stop of $task" >&2
}

migrate() {
  local spec
  spec=$(tofu -chdir=infra output -json migration_task)
  cluster=$(jq -er .cluster <<< "$spec")
  task=$(aws ecs run-task --cluster "$cluster" --launch-type FARGATE \
    --task-definition "$(jq -er .task_definition <<< "$spec")" \
    --network-configuration "$(jq -c .network_configuration <<< "$spec")" \
    --client-token "stage-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT" |
    jq -er 'select(.failures==[] and (.tasks|length)==1) | .tasks[0].taskArn // empty')
  trap stop_task EXIT
  trap 'exit 1' INT TERM
  echo "Migration task $task"
  aws ecs wait tasks-stopped --cluster "$cluster" --tasks "$task"
  trap - EXIT INT TERM
  aws ecs describe-tasks --cluster "$cluster" --tasks "$task" |
    jq -e '.tasks[0] | {stopCode,containers:[.containers[] | {name,exitCode}]}' |
    tee migration-result.json |
    jq -e '.stopCode=="EssentialContainerExited" and .containers==[{"name":"migrate","exitCode":0}]' ||
    { cat migration-result.json; fail "migration failed. Inspect CloudWatch for $task"; }
}

promote() {
  [[ $AWS_REGION == "$(jq -r .region <<< "$CONFIG")" ]] || fail "wrong AWS region"
  [[ $EDGE_READY == true ]] || fail "missing staging Worker token"
  if [[ $OPERATION == rollback ]]; then
    aws s3api head-object --bucket "$bucket" --key "staging/verified/$MANIFEST" >/dev/null
  fi
  aws s3api get-object --bucket "$bucket" --key "staging/releases/$MANIFEST.json" release.json >/dev/null
  verify_release
  jq 'del(.repositories,.bucket,.cloudflare,.web_upstream,.enable_services,.images)' \
    <<< "$CONFIG" > infra/staging.auto.tfvars.json
  printf '%s\n' 'terraform {' '  backend "s3" {}' '}' > infra/backend.tf
  tofu -chdir=infra init -input=false -lockfile=readonly -backend-config="bucket=$bucket" \
    -backend-config="region=$AWS_REGION" -backend-config=key=staging/terraform.tfstate \
    -backend-config=encrypt=true -backend-config=use_lockfile=true -backend-config="allowed_account_ids=[\"$account\"]"
  export TF_VAR_images TF_VAR_enable_services
  TF_VAR_images=$(jq -c .images release.json)
  TF_VAR_enable_services=true
  if [[ $OPERATION == bootstrap ]]; then
    TF_VAR_enable_services=false apply_plan bootstrap
  elif [[ $OPERATION == deploy ]]; then
    local existing
    existing=$(tofu -chdir=infra output -json deployed_images)
    TF_VAR_images=$(jq -ce --argjson images "$TF_VAR_images" '. + {migrate:$images.migrate}' <<< "$existing") apply_plan migrate '-target=aws_ecs_task_definition.task["migrate"]'
  else
    TF_VAR_images=$(tofu -chdir=infra output -json deployed_images |
      jq -ce --argjson images "$TF_VAR_images" '$images + {migrate:.migrate}')
  fi
  if [[ $OPERATION != rollback ]]; then (migrate); fi
  apply_plan services
  local expected
  expected=$(tofu -chdir=infra output -json service_revisions)
  cluster=$(tofu -chdir=infra output -json migration_task | jq -er .cluster)
  jq -e 'type=="object" and length==3 and all(.[]; type=="string" and length>0)' <<< "$expected" >/dev/null ||
    fail "expected three ECS services"
  local names=()
  while IFS= read -r name; do names+=("$name"); done < <(jq -r 'keys[]' <<< "$expected")
  aws ecs describe-services --cluster "$cluster" --services ${names[@]+"${names[@]}"} | verify_services "$expected"
}

edge() {
  verify_release
  jq -rj .edge release.json > edge.js
  jq '{main_module:"edge.js",compatibility_date:"2026-12-01",bindings:[
      {type:"plain_text",name:"WEB_ORIGIN",text:.web_upstream},
      {type:"plain_text",name:"API_ORIGIN",text:.api_origin}]}' <<< "$CONFIG" > metadata.json
  local cf public
  cf=$(jq -r .cloudflare <<< "$CONFIG")
  public=$(jq -r .web_origin <<< "$CONFIG")
  # integrity-check: skip reason=worker-upload-json-response
  curl "https://api.cloudflare.com/client/v4/accounts/$cf/workers/scripts/funraise-edge-staging" \
    --max-time 45 -fsS -X PUT -H "Authorization: Bearer ${CF_TOKEN:?}" \
    -F 'metadata=@metadata.json;type=application/json' -F 'edge.js=@edge.js;type=application/javascript+module' |
    jq -e '.success==true'
  [[ $(curl --max-time 20 -fsS -o /dev/null -w '%{http_code}' "$public/") == 200 ]] || fail "web smoke"
  curl --max-time 20 -fsS -D headers.txt "$public/api/v1/me" |
    jq -e '.preview==false and has("user") and .user==null'
  grep -Eiq '^cache-control:.*no-store' headers.txt || fail "missing no-store"
  aws s3api put-object --bucket "$bucket" --key "staging/verified/$MANIFEST"
  echo "Verified staging manifest $MANIFEST" >> "$GITHUB_STEP_SUMMARY"
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then
  validate
  case "$1" in
    check) check ;;
    publish) publish ;;
    promote) promote ;;
    edge) edge ;;
    *) fail "unknown phase" ;;
  esac
fi
