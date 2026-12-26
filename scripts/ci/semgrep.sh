#!/usr/bin/env bash
# Skan Semgrep (ADR-0143): job `semgrep` w security.yml i to samo lokalnie
# (Git Bash + Docker). Kod wyjścia 1 = znalezisko, 2 i więcej = błąd skanu.
#
# Obraz i reguły są przypięte, więc nowa reguła u dostawcy nie zaczerwieni
# cudzego PR-a. Aktualizacja = osobny PR z przeglądem nowych znalezisk.
# Skanowany jest indeks Git (`git add` wystarczy, commit nie jest potrzebny).
# Kontener nie ma sieci, więc nic nie wysyła.
set -euo pipefail

IMAGE='semgrep/semgrep:1.190.0@sha256:7addb2e70ff1a67e571b3b5ace219c6148b3cb0ba533008a6e1cf5d6ef164402'
RULES_SHA='bcee624f7732fd29d7fea9a3256a4aa9d3a9bbe3' # semgrep-rules, 2026-12-14
RULES_DIR="${SEMGREP_RULES_CACHE:-$HOME/.cache/semgrep-rules}/$RULES_SHA"

RULE_SETS=(
  javascript
  typescript
  rust/lang/security
  bash
  dockerfile/security
  yaml/github-actions/security
  yaml/docker-compose/security
  generic/unicode
)

# Pominięte po przeglądzie (ADR-0143): styl zamiast bezpieczeństwa albo same
# fałszywe alarmy. `v-html` pilnuje już ESLint (vue/no-v-html).
SKIPPED_RULES=(
  javascript.lang.best-practice.lazy-load-module
  javascript.lang.correctness.no-replaceall
  javascript.lang.correctness.no-stringify-keys
  javascript.lang.security.audit.detect-non-literal-regexp
  javascript.lang.security.audit.detect-redos
  javascript.lang.security.audit.detect-non-literal-fs-filename
  javascript.lang.security.audit.path-traversal.path-join-resolve-traversal
  javascript.lang.security.html-in-template-string
  javascript.vue.security.audit.xss.templates.avoid-v-html
  typescript.lang.correctness.useless-ternary
  typescript.react.portability.i18next.i18next-key-format
)

cd "$(git rev-parse --show-toplevel)"

if [[ "$(git -C "$RULES_DIR" rev-parse -q --verify HEAD 2>/dev/null)" != "$RULES_SHA" ]]; then
  mkdir -p "$RULES_DIR"
  git -C "$RULES_DIR" init -q
  git -C "$RULES_DIR" fetch -q --depth 1 https://github.com/semgrep/semgrep-rules "$RULES_SHA"
  git -C "$RULES_DIR" -c advice.detachedHead=false checkout -q "$RULES_SHA"
fi

args=(--metrics=off --disable-version-check --error --timeout 30 --severity ERROR --severity WARNING)
# Testy nie trafiają na produkcję; katalogi tests/ pomija sam Semgrep.
args+=(--exclude '*.md' --exclude '*.test.ts' --exclude '*.spec.ts' --exclude tests.rs --exclude legacy)
for set in "${RULE_SETS[@]}"; do args+=(--config "/rules/$set"); done
for rule in "${SKIPPED_RULES[@]}"; do args+=(--exclude-rule "rules.$rule"); done

# Git Bash zamienia ścieżki kontenera na windowsowe; `pwd -W` daje ścieżkę hosta.
RULES_HOST="$(cd "$RULES_DIR" && (pwd -W 2>/dev/null || pwd))"
# Semgrep na Linuksie nie łączy importu 'node:child_process' z regułami dla
# 'child_process', więc w kopii do skanu usuwamy przedrostek `node:` z importów.
# Workflow z polskimi znakami jego parser czasem po cichu pomija, więc w tej kopii
# zastępuje je `x`. Plik, którego mimo to nie da się przeczytać, to błąd skanu;
# `PartialParsing` (nieznany fragment pliku) zostaje dozwolony.
SCAN='
tar -xf - -C /src && cd /src
find . -type f \( -name "*.js" -o -name "*.mjs" -o -name "*.ts" \) -exec \
  sed -i -E "s/(from |require\(|import\()(.)node:/\1\2/" {} +
for file in .github/workflows/*.yml; do
  LC_ALL=C tr "\200-\377" x <"$file" >/tmp/file && cat /tmp/file >"$file"
done
code=0
semgrep scan --json-output=/tmp/scan.json "$@" || code=$?
[ "$code" -le 1 ] || exit "$code"
python3 -c "
import json, sys
def kind(error): return error[\"type\"] if isinstance(error[\"type\"], str) else error[\"type\"][0]
bad = [e for e in json.load(open(\"/tmp/scan.json\"))[\"errors\"] if kind(e) != \"PartialParsing\"]
for e in bad: print(\"Semgrep nie przeczytał:\", e.get(\"path\"), kind(e))
sys.exit(2 if bad else 0)
"
exit "$code"
'
git archive --format=tar "$(git write-tree)" |
  MSYS_NO_PATHCONV=1 docker run --rm -i --network none -v "$RULES_HOST:/rules:ro" "$IMAGE" \
    sh -euc "$SCAN" sh "${args[@]}"
