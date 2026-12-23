#!/usr/bin/env bash
# Repeats the jobs that GitHub cancelled because it had no computer for them. A job that ran and
# failed is a real failure: then nothing is repeated. Used by .github/workflows/retry-unassigned.yml
#
#   GH_REPO=owner/name build/retry_unassigned.sh <run id>
#
# DRY_RUN=yes only prints the decision.

set -euo pipefail

RUN="$1"
MAX_ATTEMPTS="${MAX_ATTEMPTS:-6}"
WAIT="${WAIT:-300}"

run() {
  gh api "repos/${GH_REPO}/actions/runs/${RUN}" --jq "$1"
}

while true; do
  read -r STATUS CONCLUSION ATTEMPT WORKFLOW BRANCH < <( run '"\(.status) \(.conclusion) \(.run_attempt) \(.workflow_id) \(.head_branch)"' )

  if [[ "${STATUS}" != "completed" ]]; then
    sleep 60
    continue
  fi

  echo "Attempt ${ATTEMPT}: ${CONCLUSION}"
  [[ "${CONCLUSION}" == "failure" ]] || exit 0

  # a job without a computer has no runner and no steps
  # shellcheck disable=SC2016
  read -r UNASSIGNED FAILED < <( gh api "repos/${GH_REPO}/actions/runs/${RUN}/jobs?per_page=100" --jq '
    [.jobs[] | select(.conclusion != "success" and .conclusion != "skipped")]
    | (map(select(.conclusion == "cancelled" and (.runner_id // 0) == 0 and (.steps | length) == 0)) | length) as $unassigned
    | "\($unassigned) \(length - $unassigned)"' )
  echo "${UNASSIGNED} jobs without a computer, ${FAILED} jobs that failed"

  if [[ "${UNASSIGNED}" == "0" || "${FAILED}" != "0" ]]; then
    echo "Nothing to repeat: see the log of the jobs that failed"
    exit 0
  fi

  if [[ "${ATTEMPT}" -ge "${MAX_ATTEMPTS}" ]]; then
    echo "::warning::GitHub had no computer in ${ATTEMPT} attempts"
    exit 0
  fi

  if [[ "${DRY_RUN:-no}" == "yes" ]]; then
    echo "Would repeat run ${RUN}"
    exit 0
  fi

  sleep "${WAIT}"

  # repeating an old run can cancel the build of a newer commit
  LATEST="$( gh api "repos/${GH_REPO}/actions/workflows/${WORKFLOW}/runs?branch=${BRANCH}&per_page=1" --jq '.workflow_runs[0].id' )"
  if [[ "${LATEST}" != "${RUN}" ]]; then
    echo "There is a newer run: ${LATEST}"
    exit 0
  fi

  gh run rerun "${RUN}" --repo "${GH_REPO}" --failed
  sleep 60
done
