#!/usr/bin/env bash
# =============================================================================
# OYMIKE — installation de la phase 6.5
#
# Ce script copie les fichiers de la phase 6.5 dans une installation existante.
# Il REFUSE de travailler si l'installation ne correspond pas à ce qui est attendu,
# et sauvegarde chaque fichier remplacé avant de le toucher.
#
# Usage :
#   ./appliquer.sh /chemin/vers/l-installation     (installation)
#   ./appliquer.sh --verifier /chemin/...          (contrôle seulement, n'écrit rien)
#   ./appliquer.sh --restaurer /chemin/...         (annule la dernière installation)
#
# Aucune commande destructrice : pas de suppression, pas de git reset, pas de DROP.
# =============================================================================
set -euo pipefail

ICI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FICHIERS="$ICI/fichiers"
MODE="installer"
CIBLE=""

for argument in "$@"; do
  case "$argument" in
    --verifier)  MODE="verifier" ;;
    --restaurer) MODE="restaurer" ;;
    -*) echo "Option inconnue : $argument" >&2; exit 2 ;;
    *)  CIBLE="$argument" ;;
  esac
done

if [ -z "$CIBLE" ]; then
  echo "Usage : ./appliquer.sh [--verifier|--restaurer] /chemin/vers/l-installation" >&2
  exit 2
fi
CIBLE="$(cd "$CIBLE" && pwd)"

rouge() { printf '\033[31m%s\033[0m\n' "$1"; }
vert()  { printf '\033[32m%s\033[0m\n' "$1"; }
jaune() { printf '\033[33m%s\033[0m\n' "$1"; }

# ------------------------------------------------------------------ contrôles
if [ ! -f "$CIBLE/package.json" ]; then
  rouge "Ce dossier n'est pas une installation OYMIKE (package.json absent) : $CIBLE"
  exit 1
fi
if [ ! -f "$CIBLE/src/server.js" ]; then
  rouge "src/server.js introuvable : mauvais dossier ?"
  exit 1
fi

VERSION_NOEUDS="$(node -e "console.log(process.versions.node)" 2>/dev/null || echo "absent")"
case "$VERSION_NOEUDS" in
  absent) rouge "Node.js introuvable. La phase 6.5 exige Node 20 ou plus."; exit 1 ;;
esac
MAJEUR="${VERSION_NOEUDS%%.*}"
if [ "$MAJEUR" -lt 20 ]; then
  rouge "Node.js $VERSION_NOEUDS : la phase 6.5 exige Node 20 ou plus (node:test, fetch natif)."
  exit 1
fi
vert "Node.js $VERSION_NOEUDS"

# ------------------------------------------------------------------ sauvegarde
HORODATAGE="$(date +%Y%m%d-%H%M%S)"
DESTINATION_SAUVEGARDE="$CIBLE/backups/avant-phase65-$HORODATAGE"
LISTE="$DESTINATION_SAUVEGARDE/.fichiers.txt"
JOURNAL="$CIBLE/backups/phase65-$HORODATAGE.journal"

sauvegarder() {
  mkdir -p "$DESTINATION_SAUVEGARDE"
  : > "$LISTE"
  ( cd "$FICHIERS" && find . -type f ) | sed 's|^\./||' | while read -r relatif; do
    if [ -f "$CIBLE/$relatif" ]; then
      mkdir -p "$DESTINATION_SAUVEGARDE/$(dirname "$relatif")"
      cp -p "$CIBLE/$relatif" "$DESTINATION_SAUVEGARDE/$relatif"
      echo "remplace $relatif" >> "$LISTE"
    else
      echo "nouveau $relatif" >> "$LISTE"
    fi
  done
  vert "Sauvegarde des fichiers remplacés : $DESTINATION_SAUVEGARDE"
  echo "Sauvegarde : $DESTINATION_SAUVEGARDE" >> "$JOURNAL"
}

restaurer() {
  local plus_recente
  plus_recente="$(ls -1d "$CIBLE"/backups/avant-phase65-* 2>/dev/null | sort | tail -1 || true)"
  if [ -z "$plus_recente" ]; then
    rouge "Aucune sauvegarde avant-phase65-* dans $CIBLE/backups : rien à restaurer."
    exit 1
  fi
  echo "Restauration depuis : $plus_recente"
  while read -r action relatif; do
    case "$action" in
      remplace)
        cp -p "$plus_recente/$relatif" "$CIBLE/$relatif"
        echo "  restauré   $relatif"
        ;;
      nouveau)
        # Fichier qui n'existait pas avant : on le DÉPLACE dans la sauvegarde, on ne le détruit pas.
        if [ -f "$CIBLE/$relatif" ]; then
          mkdir -p "$plus_recente/.retires"
          mv "$CIBLE/$relatif" "$plus_recente/.retires/$(basename "$relatif")"
          echo "  retiré     $relatif (conservé dans la sauvegarde)"
        fi
        ;;
    esac
  done < "$plus_recente/.fichiers.txt"
  jaune "Les migrations 014 à 017 sont DÉJÀ appliquées en base : elles ne sont pas annulées"
  jaune "automatiquement (aucune suppression de données). Voir LIRE-MOI.md, section « Revenir en arrière »."
  vert "Restauration terminée. Relancez « npm test » pour confirmer."
}

# ------------------------------------------------------------------ vérifier
verifier() {
  echo "Comparaison de $FICHIERS avec $CIBLE …"
  local ecarts
  ecarts="$( ( cd "$FICHIERS" && find . -type f ) | sed 's|^\./||' | while read -r relatif; do
    if [ ! -f "$CIBLE/$relatif" ]; then
      echo "  MANQUANT   $relatif"
    elif ! cmp -s "$FICHIERS/$relatif" "$CIBLE/$relatif"; then
      echo "  DIFFÉRENT  $relatif"
    fi
  done )"
  if [ -z "$ecarts" ]; then
    vert "  Intégralité des fichiers de la phase 6.5 : identiques à ceux du colis."
  else
    echo "$ecarts"
    echo "$ecarts" | grep -c . | sed 's/^/  Écarts : /'
  fi
  echo
  echo "Contrôle des migrations en base :"
  if [ ! -d "$CIBLE/node_modules/pg" ]; then
    jaune "  Dépendances non installées : lancez « npm ci » puis « npm run migrate:status »."
  else
    ( cd "$CIBLE" && node src/db/migrate.js status 2>&1 | grep -E "Migrations|appliqu" | tail -2 ) \
      || jaune "  État non lisible : lancez « npm run migrate:status » dans l'installation."
  fi
}

case "$MODE" in
  verifier)  verifier; exit 0 ;;
  restaurer) restaurer; exit 0 ;;
esac

# ------------------------------------------------------------------ installer
echo "Installation de la phase 6.5 dans : $CIBLE"
sauvegarder
( cd "$FICHIERS" && find . -type f ) | sed 's|^\./||' | while read -r relatif; do
  mkdir -p "$CIBLE/$(dirname "$relatif")"
  cp "$FICHIERS/$relatif" "$CIBLE/$relatif"
done
TOTAL="$( ( cd "$FICHIERS" && find . -type f ) | wc -l )"
vert "$TOTAL fichiers en place."

echo
echo "Étape suivante, DANS l'installation :"
echo "  npm ci                  # dépendances exactes"
echo "  npm run migrate         # applique 014, 015, 016, 017 (idempotent)"
echo "  npm test                # attendu : 263 tests, 263 réussis"
echo
jaune "Ne déployez pas avant que « npm test » affiche 263/263."
vert "Journal : $JOURNAL"
