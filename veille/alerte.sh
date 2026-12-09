#!/usr/bin/env bash
# Opens a GitHub issue when the watch keeps failing, closes it when it works again.
# The issue notifies the repository owner by e-mail (GitHub notifications).
# If issues are disabled on the repository, the script exits 1 instead: the run
# turns red and GitHub's "run failed" e-mail plays the same role.
#   - benchmark: the Artificial Analysis read failed ALERTE_SEUIL times in a row
#     (counter kept in veille-data/etat/echecs-benchmark by the workflow);
#   - workflow: the job itself failed (JOB_STATUS=failure).
# Usage (in the workflow, always run): JOB_STATUS=... GH_TOKEN=... veille/alerte.sh
set -euo pipefail
D=${CRAMPON_VEILLE_DATA:-veille-data}
SEUIL=${ALERTE_SEUIL:-2}
RUN="$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"

ISSUES=$(gh api "repos/$GITHUB_REPOSITORY" --jq .has_issues 2>/dev/null || echo false)
ALERTE=0

ouverte() {  # number of the open issue with exactly this title, or nothing
  gh issue list --state open --limit 100 --json number,title \
    --jq ".[] | select(.title == \"$1\") | .number" | head -1
}
ouvrir() {   # title, body
  if [ "$ISSUES" != true ]; then
    echo "::error::$1 (issues disabled on the repository: failing the run so GitHub sends its e-mail)"
    ALERTE=1
  elif [ -z "$(ouverte "$1")" ]; then
    gh issue create --title "$1" --body "$2" >/dev/null && echo "issue opened: $1"
  fi
}
fermer() {   # title, comment
  [ "$ISSUES" = true ] || return 0
  local n; n=$(ouverte "$1")
  if [ -n "$n" ]; then
    gh issue close "$n" --comment "$2" >/dev/null && echo "issue closed: $1"
  fi
}

T_BENCH="Veille : la lecture d'Artificial Analysis échoue"
T_JOB="Veille : le workflow échoue"

n=$(cat "$D/etat/echecs-benchmark" 2>/dev/null || echo 0)
if [ "$n" -ge "$SEUIL" ]; then
  err=$(tail -c 1500 "$D/etat/derniere-erreur-benchmark" 2>/dev/null || true)
  ouvrir "$T_BENCH" "La lecture de la page Artificial Analysis a échoué $n fois de suite. Les anciens scores sont gardés, les règles ne suivent plus les nouveaux modèles.

Dernier passage : $RUN

\`\`\`
$err
\`\`\`

Script : \`veille/refresh_mobile_benchmark.py\` (et son équivalent dans l'appli : \`src/services/veille/benchmark.ts\`). Cette issue se ferme seule au premier relevé réussi."
elif [ "$n" -eq 0 ]; then
  fermer "$T_BENCH" "Relevé réussi : $RUN"
fi

if [ "${JOB_STATUS:-success}" = failure ]; then
  ouvrir "$T_JOB" "Le passage de la veille a échoué : $RUN

Cette issue se ferme seule au premier passage réussi."
elif [ "${JOB_STATUS:-}" = success ]; then
  fermer "$T_JOB" "Passage réussi : $RUN"
fi

exit $ALERTE
