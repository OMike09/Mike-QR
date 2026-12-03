# Migrations 032–033 — intégrité et code client de consignation

La migration `032_consignment_integrity.sql` complète le schéma introduit en 030 : liens établissement/type, contrôle des restitutions au-delà du solde et journal append-only.

La migration `033_consignment_customer_codes.sql` ajoute un code client aux dépôts. Elle attribue un code aux dépôts déjà présents, crée l’unicité du code par établissement et impose qu’un dépôt ait un code tandis qu’une restitution n’en porte pas. Les restitutions continuent de référencer le dépôt d’origine; son code est repris dans l’historique. Aucun paiement, versement ou remboursement n’est écrit en caisse par ce module.

## Avant application

1. Faire et vérifier une sauvegarde de la base, conformément à la procédure d’exploitation.
2. Contrôler l’état des migrations avec `npm run migrate:status`.
3. Vérifier que les éventuelles lignes préexistantes de `consignment_transactions` respectent déjà les invariants de 032 : type et dépôt d’origine du même établissement, même type, restitutions cumulées inférieures ou égales au dépôt. Une incohérence annule l’application de 032 sans modifier les lignes.
4. Vérifier que chaque opération de type `deposit` n’a pas déjà un code manuel en doublon dans le même établissement, si la colonne `public_code` existe à la suite d’une préinstallation. La migration 033 rétro-remplit les codes absents; les doublons font échouer la création de l’index unique et annulent la migration.
5. Après validation de la sauvegarde et de la fenêtre d’intervention, appliquer avec `npm run migrate`. Les migrations sont ordonnées et transactionnelles; ne pas appliquer 033 avant 032.

## Vérifications après migration

- `schema_migrations` contient les versions 032 et 033 sans dérive d’empreinte.
- Aucun dépôt n’est sans code et aucune restitution n’a de code :

  ```sql
  SELECT
    count(*) FILTER (WHERE direction='deposit' AND public_code IS NULL) AS depots_sans_code,
    count(*) FILTER (WHERE direction='return' AND public_code IS NOT NULL) AS restitutions_avec_code
  FROM consignment_transactions;
  ```

  Les deux résultats doivent être `0`.
- Aucun code n’est dupliqué dans un établissement :

  ```sql
  SELECT venue_id, public_code, count(*)
  FROM consignment_transactions
  WHERE public_code IS NOT NULL
  GROUP BY venue_id, public_code
  HAVING count(*) > 1;
  ```

  La requête ne doit retourner aucune ligne.
- Les tests `test/39-consignation.test.js` valident les codes, leur recherche, l’idempotence, la reprise après collision, les restitutions partielles, la concurrence, l’isolation et le journal append-only.
- Le code client est à remettre au client lors du dépôt. Les restitutions n’en génèrent pas un nouveau. Toute correction historique se fait par une écriture compensatrice; les comptes applicatifs ne modifient ou ne suppriment pas une ligne du journal.

## Retour arrière

Ne pas supprimer les déclencheurs ni les contraintes en production pour contourner une anomalie. Les migrations n’effacent aucune opération; 033 n’ajoute qu’un code aux dépôts. Le retour applicatif conserve les codes déjà attribués. Si une incohérence est découverte, suspendre les écritures de consignation, diagnostiquer depuis une sauvegarde et préparer une migration corrective vers l’avant. Une restauration de sauvegarde ne se fait qu’avec l’autorisation de l’exploitant et après mesure de son impact sur les données postérieures à cette sauvegarde.
