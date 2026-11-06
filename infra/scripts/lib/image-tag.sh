#!/usr/bin/env bash
# Wspólna walidacja tagu obrazu (S-10). Tag trafia do nazwy obrazu i do .env,
# więc dopuszczamy wyłącznie semver wydania albo sha-<hex> — bez cudzysłowów,
# spacji, `$`, `;`, `|`, `&` i backslashy.
valid_image_tag() {
  local tag="${1:-}"
  [[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+([-.][A-Za-z0-9.]+)?$ ]] ||
    [[ "$tag" =~ ^sha-[0-9a-f]{7,40}$ ]]
}

# Atomowa zmiana IMAGE_TAG w pliku env. awk zamiast sed: wartość nie jest
# interpretowana jako wyrażenie sed (brak `|` i `&` w tagu i tak wymusza
# walidacja, ale zapis ma być odporny także przy przyszłych zmianach).
set_image_tag_in_file() {
  local file="$1" tag="$2" tmp
  tmp="$(mktemp "${file}.XXXXXX")"
  awk -v tag="$tag" '
    /^IMAGE_TAG=/ { print "IMAGE_TAG=" tag; found = 1; next }
    { print }
    END { if (!found) print "IMAGE_TAG=" tag }
  ' "$file" > "$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$file"
}
