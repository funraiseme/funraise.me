#!/usr/bin/env bash
set -euo pipefail
check_rollback_images() {
  local role repository digest
  for role in api web worker; do
    repository=$(jq -er --arg role "$role" '.images[$role].repository' release.json)
    digest=$(jq -er --arg role "$role" '.images[$role].digest' release.json)
    aws ecr batch-get-image --registry-id "$account" --repository-name "$repository" \
      --image-ids "imageDigest=$digest" | jq -e --arg digest "$digest" \
      '.failures==[] and [.images[].imageId.imageDigest]==[$digest]' >/dev/null ||
      fail "rollback $role digest unavailable"
  done
}

check_running_images() {
  local live revisions role image revision service
  live=$(aws ecs describe-services --cluster funraise-staging --services \
    funraise-staging-api funraise-staging-web funraise-staging-worker) || fail "ECS lookup"
  revisions=$(jq -ce '[.services[] | {key:.serviceName,value:.taskDefinition}] | from_entries' <<< "$live") ||
    fail "missing service revisions"
  verify_services "$revisions" <<< "$live"
  for role in api web worker; do
    service="funraise-staging-$role"
    revision=$(jq -er --arg name "$service" '.[$name]|strings|select(length>0)' <<< "$revisions") ||
      fail "missing $role revision"
    image=$(jq -er --arg role "$role" '.images[$role] | .repository+"@"+.digest' release.json)
    image="$account.dkr.ecr.$AWS_REGION.amazonaws.com/$image"
    aws ecs describe-task-definition --task-definition "$revision" |
      jq -e --arg revision "$revision" --arg role "$role" --arg image "$image" '
        .taskDefinition | .taskDefinitionArn==$revision and .status=="ACTIVE" and
        (.containerDefinitions|length)==1 and (.containerDefinitions[0] |
        .name==$role and .image==$image and
        [.environment[]|select(.name=="FUNRAISE_PREVIEW").value]==["0"])' >/dev/null ||
      fail "unexpected $role image or preview configuration"
  done
}

probe() {
  local code
  code=$(curl --max-time 8 -sS --proto '=https' --max-filesize 4194304 \
    -H 'Cache-Control: no-cache' -D headers.txt -o response -w '%{http_code}' "$public$1") ||
    fail "public request $1"
  [[ $code == "$2" ]] || fail "unexpected response status for $1"
  tr -d '\r' < headers.txt | grep -Eiq "^x-funraise-release: *$MANIFEST$" || fail "edge revision mismatch"
  if [[ $1 == /api/* ]]; then
    grep -Eiq '^cache-control:.*no-store' headers.txt || fail "missing no-store"
  fi
}

accept_release() (
  local scratch public
  check_running_images
  public=$(jq -er .web_origin <<< "$CONFIG")
  scratch=$(mktemp -d)
  trap 'rm -rf "$scratch"' EXIT
  # Keep user-facing responses and headers off the runner console and artifacts.
  cd "$scratch" || fail "acceptance workspace"
  probe / 200
  grep -Fq '<main' response || fail "English page"
  probe /es 200
  grep -Fq 'lang="es"' response || fail "Spanish page"
  probe /api/v1/me 200
  jq -se 'length==1 and (.[0] | .preview==false and has("user") and .user==null)' response >/dev/null ||
    fail "unexpected anonymous session"
  probe /api/v1/accounting 200
  jq -se 'length==1 and (.[0] | (.petitions|type=="array") and (.accounting |
    .currency=="USD" and ([.settledCents,.feesCents,.refundsCents,.disputesCents,.payoutsCents,.balanceCents] |
      all(.[]; type=="string" and test("^-?[0-9]+$")))))' response >/dev/null || fail "accounting contract"
  probe /api/v1/admin/audit 401
  echo "Staging acceptance passed"
)

inspect_release() (
  set +x
  local scratch account bucket
  [[ $MANIFEST =~ ^[a-f0-9]{64}$ ]] || fail "invalid manifest"
  validate_config
  [[ $AWS_REGION == "$(jq -r .region <<< "$CONFIG")" ]] || fail "wrong AWS region"
  scratch=$(mktemp -d)
  trap 'rm -rf "$scratch"' EXIT
  cd "$scratch" || fail "manifest workspace"
  aws s3api head-object --bucket "$bucket" --key "staging/verified/$MANIFEST" >/dev/null ||
    fail "missing verification marker"
  aws s3api get-object --bucket "$bucket" --key "staging/releases/$MANIFEST.json" release.json >/dev/null ||
    fail "missing release"
  OPERATION=rollback ROLLBACK=$MANIFEST GITHUB_SHA=unused verify_release
  if [[ $1 == rollback-check ]]; then
    check_rollback_images
    echo "Verified rollback manifest and application images"
  else
    accept_release
  fi
)

fail() { echo "Staging refused: $*" >&2; exit 1; }

validate() {
  [[ $GITHUB_REF == refs/heads/main && $GITHUB_REPOSITORY == funraiseme/funraise.me &&
     $CONFIRMATION == "$OPERATION staging" ]] || fail "wrong target or confirmation"
  case "$OPERATION" in
    bootstrap|deploy) [[ -z $ROLLBACK ]] || fail "unexpected rollback manifest" ;;
    rollback) [[ $ROLLBACK =~ ^[a-f0-9]{64}$ ]] || fail "invalid rollback manifest" ;;
    *) fail "unknown operation" ;;
  esac
  validate_config
}

validate_config() {
  jq -se '
    select(length == 1) | .[0] |
    .environment == "staging" and (.account_id | test("^[0-9]{12}$")) and
    (.region | test("^[a-z]+-[a-z]+-[0-9]+$")) and
    (.bucket | test("^[a-z0-9][a-z0-9-]{2,62}$")) and
    (.cloudflare | test("^[a-f0-9]{32}$")) and
    ([.api_origin,.web_origin,.web_upstream] | (unique|length)==3 and
      all(.[]; test("^https://[a-z0-9.-]+$"))) and
    (.repositories | keys == ["api","migrate","web","worker"] and
      ([ .[] ] | unique | length)==4 and all(.[]; test("^[a-z0-9][a-z0-9._/-]+$"))) and
    (.network.private_subnets | type=="array" and (unique|length)>=2 and all(.[]; test("^subnet-[0-9a-f]+$"))) and
    (.network.security_groups | [.api,.worker,.migrate,.web] | all(.[]; test("^sg-[0-9a-f]+$"))) and
    (.network.target_groups | [.api,.web] | all(.[]; test("^arn:aws:elasticloadbalancing:"))) and
    (.parameters | .database_url!=.migration_database_url and
      ([.database_url,.migration_database_url,.valkey_url,.braintree_sandbox_merchant_id,
        .braintree_sandbox_public_key,.braintree_sandbox_private_key] |
        all(.[]; test("^/[A-Za-z0-9._/-]+$")))) and
    (.ses_identity | test("^[A-Za-z0-9@.+_-]+$")) and
    (.email_from | test("^[^@[:space:]]+@[^@[:space:]]+$")) and
    (.alarm_topic_arn | startswith("arn:aws:sns:"))
  ' <<< "$CONFIG" >/dev/null 2>&1 || fail "invalid STAGING_CONFIG"
  bucket=$(jq -r .bucket <<< "$CONFIG")
  api=$(jq -r .api_origin <<< "$CONFIG")
  account=$(jq -r .account_id <<< "$CONFIG")
}

# Do not echo responses or diagnostics containing variable values. The secret
# endpoint returns metadata only. Read the canonical repository regardless of cwd.
staging_read() {
  gh api --hostname github.com --method GET "repos/funraiseme/funraise.me/$1" 2>/dev/null |
    jq -er "$2" 2>/dev/null
}

preflight() {
  set +x
  local environment=environments/staging role CONFIG account api bucket
  staging_read actions/workflows/staging.yml '.state=="active"' >/dev/null ||
    fail "staging workflow disabled or inaccessible"
  staging_read "$environment" '
    .name=="staging" and .deployment_branch_policy.custom_branch_policies==true and
    any(.protection_rules[]; .type=="required_reviewers" and (.reviewers|length)>0)
  ' >/dev/null || fail "missing or inaccessible staging environment, branch restrictions or required reviewers"
  staging_read "$environment/deployment-branch-policies" '
    .total_count==1 and
    .branch_policies[0].name=="main" and .branch_policies[0].type=="branch"
  ' >/dev/null || fail "require a single staging deployment branch policy for main"
  CONFIG=$(staging_read "$environment/variables/STAGING_CONFIG" '.value | strings | select(length>0)') ||
    fail "missing or inaccessible STAGING_CONFIG"
  validate_config
  role=$(staging_read "$environment/variables/STAGING_ROLE" '.value | strings | select(length>0)') ||
    fail "missing or inaccessible STAGING_ROLE"
  [[ $role =~ ^arn:aws:iam::${account}:role/[A-Za-z0-9+=,.@_/-]+$ && $role != */ ]] ||
    fail "invalid STAGING_ROLE or account mismatch"
  staging_read "$environment/secrets/STAGING_CF_TOKEN" '.name=="STAGING_CF_TOKEN"' >/dev/null ||
    fail "missing or inaccessible STAGING_CF_TOKEN metadata"
  echo "Staging GitHub preflight passed"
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
    '{images:.,$edge,$api,$sha,acceptance:1}' images.json > release.json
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
    .acceptance==1 and .api==$cfg.api_origin and (.edge|type=="string" and length>0) and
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
          (.type=="aws_cloudwatch_dashboard" and .name=="operations" and .index==0) or
          (.type=="aws_cloudwatch_log_metric_filter" and .name=="queue" and .index==0) or
          (.type=="aws_cloudwatch_log_metric_filter" and .name=="worker_events" and
            (.index=="jobs" or .index=="notices" or .index=="vault" or .index=="verified")) or
          (.type=="aws_cloudwatch_log_metric_filter" and .name=="payment_recovery" and
            (.index=="failure" or .index=="backlog" or .index=="heartbeat" or .index=="statement" or .index=="processor"))) and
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
  if [[ $OPERATION == rollback ]]; then check_rollback_images; fi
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
  jq --arg manifest "$MANIFEST" '{main_module:"edge.js",compatibility_date:"2026-12-01",bindings:[
      {type:"plain_text",name:"STAGING_RELEASE",text:$manifest},
      {type:"plain_text",name:"WEB_ORIGIN",text:.web_upstream},
      {type:"plain_text",name:"API_ORIGIN",text:.api_origin}]}' <<< "$CONFIG" > metadata.json
  local cf
  cf=$(jq -r .cloudflare <<< "$CONFIG")
  # integrity-check: skip reason=worker-upload-json-response
  curl "https://api.cloudflare.com/client/v4/accounts/$cf/workers/scripts/funraise-edge-staging" \
    --max-time 45 -fsS -X PUT -H "Authorization: Bearer ${CF_TOKEN:?}" \
    -F 'metadata=@metadata.json;type=application/json' -F 'edge.js=@edge.js;type=application/javascript+module' |
    jq -e '.success==true'
  accept_release
  aws s3api put-object --bucket "$bucket" --key "staging/verified/$MANIFEST"
  echo "Verified staging manifest $MANIFEST" >> "$GITHUB_STEP_SUMMARY"
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then
  if [[ ${1:-} == preflight ]]; then
    preflight
    exit 0
  fi
  if [[ ${1:-} == acceptance || ${1:-} == rollback-check ]]; then
    inspect_release "$1"
    exit 0
  fi
  validate
  case "$1" in
    check) check ;;
    publish) publish ;;
    promote) promote ;;
    edge) edge ;;
    *) fail "unknown phase" ;;
  esac
fi
