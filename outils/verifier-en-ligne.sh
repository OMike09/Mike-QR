#!/usr/bin/env bash
# Contrôle d'un déploiement, depuis n'importe quelle machine disposant de curl.
# Usage : ./verifier-en-ligne.sh https://qr.oymiketech.com
set -uo pipefail
BASE="${1:-}"
if [ -z "$BASE" ]; then echo "Usage : ./verifier-en-ligne.sh https://votre-domaine" ; exit 2; fi
BASE="${BASE%/}"
vert() { printf '\033[32m%s\033[0m\n' "$1"; }
rouge() { printf '\033[31m%s\033[0m\n' "$1"; }
jaune() { printf '\033[33m%s\033[0m\n' "$1"; }
echecs=0

echo "Contrôle de $BASE"
echo

echo "── 1. Santé du service ─────────────────────────────────────────────"
SANTE="$(curl -s --max-time 20 "$BASE/api/health")"
if [ -z "$SANTE" ]; then rouge "Aucune réponse. Le service est-il démarré ?"; exit 1; fi
echo "$SANTE"
PHASE="$(printf '%s' "$SANTE" | grep -o '"phase":"[^"]*"' | cut -d'"' -f4)"
VERSION="$(printf '%s' "$SANTE" | grep -o '"version":"[^"]*"' | cut -d'"' -f4)"
DERNIER="$(printf '%s' "$SANTE" | grep -o '"dernier":[0-9]*' | cut -d: -f2)"
if [ "$PHASE" = "6.5" ]; then vert "  phase 6.5 : OUI (version $VERSION)"; else
  rouge "  phase 6.5 : NON — la production exécute une version antérieure (version ${VERSION:-?})"; echecs=$((echecs+1)); fi
if [ "${DERNIER:-0}" -ge 17 ]; then vert "  schéma : niveau $DERNIER"; else
  rouge "  schéma : niveau ${DERNIER:-?} (attendu 17) — migrations 014 à 017 non appliquées"; echecs=$((echecs+1)); fi
echo

echo "── 2. Fichiers de la phase 6.5 ─────────────────────────────────────"
for fichier in /qr-code.js /espace/qr.js /espace/stocks.js /admin/comptes.js; do
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$BASE$fichier")"
  if [ "$code" = "200" ]; then vert "  200  $fichier"; else rouge "  $code  $fichier"; echecs=$((echecs+1)); fi
done
echo

echo "── 3. Version du cache du navigateur ───────────────────────────────"
SW="$(curl -s --max-time 20 "$BASE/sw.js")"
if printf '%s' "$SW" | grep -q "md-v3"; then vert "  service worker : md-v3"; else
  rouge "  service worker : version ancienne (le navigateur servira l'ancienne interface)"; echecs=$((echecs+1)); fi
echo

echo "── 4. Rubriques visibles dans les pages ────────────────────────────"
for page in /espace/index.html /admin/index.html; do
  n="$(curl -s --max-time 20 "$BASE$page" | grep -cE 'qr\.js|stocks\.js|comptes\.js|qr-code\.js')"
  if [ "$n" -gt 0 ]; then vert "  $page : $n fichier(s) 6.5 référencé(s)"; else rouge "  $page : aucun fichier 6.5 référencé"; echecs=$((echecs+1)); fi
done
echo

if [ "$echecs" -eq 0 ]; then vert "TOUT EST EN LIGNE. La 6.5 est réellement servie."
else rouge "$echecs contrôle(s) en échec : le déploiement n'a pas pris, ou la base est en retard."; fi
exit 0
