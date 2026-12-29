#!/bin/bash
# scripts/utils/check_secrets.sh
# Automated Secret Scanning Hook
#
# Scans staged files for hardcoded secrets: AWS access keys, and assignments of
# password/secret/token/api_key to a string literal. Lockfiles and markdown are
# skipped.
#
# Two intentional exclusions (matching gitleaks/trufflehog/detect-secrets
# practice — these are the classic secret-scanner false positives):
#
#   1. Test files / directories. Tests legitimately contain dummy credentials
#      and fixtures (e.g. a throwaway test-account password); those are not real
#      secrets.
#
#   2. Lines carrying an inline `secret-scan:allow <reason>` marker. Use this
#      ONLY for intentional, guarded values — e.g. a dev-only fallback that the
#      app refuses to start in production with. Always state the reason, and
#      prefer removing the secret entirely when possible.

STAGED_FILES=$(git diff --cached --name-only --diff-filter=ACM \
  | grep -vE '\.lock$|\.md$' \
  | grep -vE '(^|/)tests?/|(^|/)__tests__/|\.(spec|test)\.(js|jsx|ts|tsx|mjs|cjs)$' \
  || true)

if [ -z "$STAGED_FILES" ]; then
    exit 0
fi

PATTERN='AKIA[0-9A-Z]{16}|(password|secret|token|api_key|apikey)\s*=\s*["'"'"'].+["'"'"']'

while IFS= read -r FILE; do
    [ -n "$FILE" ] || continue
    [ -f "$FILE" ] || continue
    # Report matches, but skip lines explicitly allow-listed with a reason.
    MATCHES=$(grep -niE "$PATTERN" "$FILE" | grep -viE 'secret-scan:allow' || true)
    if [ -n "$MATCHES" ]; then
        echo "🚨 ERROR: Potential hardcoded secret found in staged file: $FILE"
        printf '%s\n' "$MATCHES" | head -5
        echo "Please remove the secret and use an environment variable or KMS integration."
        echo "(If this is an intentional, guarded value, add '# secret-scan:allow <reason>' to the line.)"
        exit 1
    fi
done <<< "$STAGED_FILES"

exit 0