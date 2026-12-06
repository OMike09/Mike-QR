'use strict';

// Consignation : journal append-only des dépôts et restitutions par établissement.
// Les montants sont figés au dépôt; les restitutions débitent un lot précis sous verrou.

const crypto = require('crypto');
const { badRequest, conflict, notFound, tooMany } = require('../../http/http');
const { withTransaction } = require('../../db/pool');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PHONE = /^[0-9+().\s-]{7,32}$/;
const MAX_QUANTITY = 10000;
const MAX_DEPOSIT_XOF = 1000000000;

const WITHDRAWAL_CODE = /^(?:[A-HJ-NP-Z2-9]{8}|[A-F0-9]{32})$/;
const WITHDRAWAL_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function createConsignmentService({ pool }) {
  const hashCode = code => crypto.createHash('sha256').update(code).digest('hex');
  async function emettreCode(db, depositId) {
    for (let attempt = 0; attempt < 12; attempt++) {
    let code;
    do {
      code = Array.from({length: 8}, () => WITHDRAWAL_ALPHABET[crypto.randomInt(WITHDRAWAL_ALPHABET.length)]).join('');
    } while (!/[A-Z]/.test(code) || !/[2-9]/.test(code));
    const hash = hashCode(code);
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['consignment-code:' + hash]);
    const existing = await db.query('SELECT 1 FROM consignment_withdrawal_credentials WHERE code_hash=$1', [hash]);
    if (existing.rowCount) continue;
    const {rows:[row]}=await db.query(`INSERT INTO consignment_withdrawal_credentials (deposit_id,code_hash,expires_at)
      VALUES ($1,$2,now()+make_interval(days => COALESCE((SELECT (value #>> '{}')::integer FROM platform_settings WHERE key='consignment.expiry_days'),90))) ON CONFLICT (deposit_id) DO UPDATE
      SET code_hash=EXCLUDED.code_hash, expires_at=EXCLUDED.expires_at, consumed_at=NULL RETURNING expires_at`, [depositId,hash]);
    return {withdrawalCode:code,withdrawalExpiresAt:row.expires_at};
    }
    throw conflict('Impossible de générer un code unique. Réessayez.', 'CONSIGNMENT_CODE_COLLISION');
  }
  const texte = (value, max = 200) => String(value ?? '').trim().slice(0, max);
  const identifiant = (value, label) => {
    const id = String(value ?? '');
    if (!UUID.test(id)) throw badRequest(`${label} invalide.`, 'CONSIGNMENT_ID');
    return id;
  };
  const quantite = (value, label = 'quantité', max = MAX_QUANTITY) => {
    const number = typeof value === 'number' ? value
      : typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : NaN;
    if (!Number.isSafeInteger(number) || number < 1 || number > max) {
      throw badRequest(`La ${label} doit être un entier entre 1 et ${max}.`, 'CONSIGNMENT_QUANTITY');
    }
    return number;
  };
  const montant = (value) => {
    const number = typeof value === 'number' ? value
      : typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : NaN;
    if (!Number.isSafeInteger(number) || number < 0 || number > MAX_DEPOSIT_XOF) {
      throw badRequest(`La valeur de consigne doit être un montant entier entre 0 et ${MAX_DEPOSIT_XOF} FCFA.`, 'CONSIGNMENT_AMOUNT');
    }
    return number;
  };
  const cleIdempotence = (value) => {
    const key = String(value ?? '').trim();
    if (key.length < 8 || key.length > 100) {
      throw badRequest('Une clé d’idempotence de 8 à 100 caractères est obligatoire.', 'CONSIGNMENT_IDEMPOTENCY_KEY');
    }
    return key;
  };
  const limite = (value, fallback = 100, maximum = 200) => {
    const n = Number(value);
    return Number.isSafeInteger(n) && n > 0 ? Math.min(maximum, n) : fallback;
  };

  async function auditer(db, { venueId, actor, action, entityId, summary, after, requestId = '' }) {
    await db.query(
      `INSERT INTO audit_log (venue_id, actor_id, actor_label, actor_role, action, entity_type, entity_id,
                              summary, after_data, request_id)
       VALUES ($1,$2,$3,$4,$5,'consignment',$6,$7,$8::jsonb,$9)`,
      [venueId, actor?.userId || null, actor?.displayName || 'Personnel', (actor?.roles || []).join(''),
        action, String(entityId || ''), summary, JSON.stringify(after ?? {}), requestId]);
  }

  async function lireTransaction(venueId, transactionId, db = pool) {
    const { rows } = await db.query(
      `SELECT x.id,x.venue_id,x.type_id,t.name AS type_name,t.unit_label,x.direction,x.source_deposit_id,
              x.public_code,source.public_code AS source_deposit_code, COALESCE(source.items_description,x.items_description) AS items_description,
              x.quantity,x.unit_deposit_xof,x.total_xof,x.party_name,x.party_phone,x.note,x.actor_id,x.created_at,
              CASE WHEN x.direction='deposit' THEN
                GREATEST(x.quantity-COALESCE((SELECT sum(r.quantity)::int FROM consignment_transactions r
                  WHERE r.source_deposit_id=x.id AND r.direction='return'),0),0)::int
                ELSE NULL END AS quantity_outstanding
         FROM consignment_transactions x
         JOIN consignment_types t ON t.id=x.type_id AND t.venue_id=x.venue_id
         LEFT JOIN consignment_transactions source ON source.id=x.source_deposit_id AND source.venue_id=x.venue_id
        WHERE x.venue_id=$1 AND x.id=$2`, [venueId, transactionId]);
    if (!rows.length) throw notFound('Opération de consignation introuvable dans cet établissement.', 'CONSIGNMENT_TRANSACTION_NOT_FOUND');
    return rows[0];
  }

  async function listerTypes(venueId, { archives = false } = {}) {
    const { rows } = await pool.query(
      `SELECT t.id,t.venue_id,t.name,t.unit_label,t.deposit_xof,t.is_active,t.created_at,t.updated_at,
              (SELECT count(*)::int FROM consignment_transactions x
                WHERE x.type_id=t.id AND x.direction='deposit') AS deposits_count
         FROM consignment_types t
        WHERE t.venue_id=$1 AND NOT t.cash_xof AND NOT t.free_items AND ($2::boolean OR t.is_active)
        ORDER BY t.is_active DESC,t.name`, [venueId, Boolean(archives)]);
    return rows;
  }

  async function creerType(venueId, input = {}, { actor, requestId = '' } = {}) {
    const name = texte(input.name, 160);
    const unitLabel = texte(input.unitLabel ?? input.unit_label ?? 'unité', 40);
    const depositXof = montant(input.depositXof ?? input.deposit_xof ?? 0);
    if (name.length < 2) throw badRequest('Le nom du type doit contenir au moins 2 caractères.', 'CONSIGNMENT_TYPE_NAME');
    if (unitLabel.length < 1) throw badRequest('Indiquez l’unité (bouteille, caisse, etc.).', 'CONSIGNMENT_UNIT');
    return withTransaction(pool, async (db) => {
      try {
        const { rows } = await db.query(
          `INSERT INTO consignment_types (venue_id,name,unit_label,deposit_xof,created_by)
           VALUES ($1,$2,$3,$4,$5)
           RETURNING id,venue_id,name,unit_label,deposit_xof,is_active,created_at,updated_at`,
          [venueId, name, unitLabel, depositXof, actor?.userId || null]);
        const type = rows[0];
        await auditer(db, { venueId, actor, action: 'consignment.type_created', entityId: type.id,
          summary: `Type de consigne « ${name} » créé.`, after: type, requestId });
        return type;
      } catch (error) {
        if (error.code === '23505') throw conflict('Un type actif porte déjà ce nom.', 'CONSIGNMENT_TYPE_DUPLICATE');
        throw error;
      }
    });
  }

  async function modifierType(venueId, typeId, fields = {}, { actor, requestId = '' } = {}) {
    const id = identifiant(typeId, 'Type de consigne');
    const changes = {};
    if (fields.name !== undefined) {
      changes.name = texte(fields.name, 160);
      if (changes.name.length < 2) throw badRequest('Le nom du type doit contenir au moins 2 caractères.', 'CONSIGNMENT_TYPE_NAME');
    }
    if (fields.unitLabel !== undefined || fields.unit_label !== undefined) {
      changes.unit_label = texte(fields.unitLabel ?? fields.unit_label, 40);
      if (!changes.unit_label) throw badRequest('Indiquez l’unité (bouteille, caisse, etc.).', 'CONSIGNMENT_UNIT');
    }
    if (fields.depositXof !== undefined || fields.deposit_xof !== undefined) {
      changes.deposit_xof = montant(fields.depositXof ?? fields.deposit_xof);
    }
    if (fields.isActive !== undefined || fields.is_active !== undefined) {
      const active = fields.isActive ?? fields.is_active;
      if (typeof active !== 'boolean') throw badRequest('isActive doit être vrai ou faux.', 'CONSIGNMENT_ACTIVE');
      changes.is_active = active;
    }
    const keys = Object.keys(changes);
    if (!keys.length) throw badRequest('Aucun champ modifiable fourni.', 'CONSIGNMENT_TYPE_FIELDS');
    const columns = { name: 'name', unit_label: 'unit_label', deposit_xof: 'deposit_xof', is_active: 'is_active' };
    const values = [venueId, id];
    const sets = keys.map((key) => { values.push(changes[key]); return `${columns[key]}=$${values.length}`; });
    try {
      return await withTransaction(pool, async (db) => {
        const before = (await db.query(
          `SELECT id,name,unit_label,deposit_xof,is_active FROM consignment_types
            WHERE venue_id=$1 AND id=$2 AND NOT cash_xof AND NOT free_items FOR UPDATE`, [venueId, id])).rows[0];
        if (!before) throw notFound('Type de consigne introuvable dans cet établissement.', 'CONSIGNMENT_TYPE_NOT_FOUND');
        const { rows } = await db.query(
          `UPDATE consignment_types SET ${sets.join(',')},updated_at=now()
            WHERE venue_id=$1 AND id=$2
            RETURNING id,venue_id,name,unit_label,deposit_xof,is_active,updated_at`, values);
        await auditer(db, { venueId, actor, action: 'consignment.type_updated', entityId: id,
          summary: `Type de consigne « ${before.name} » modifié.`, after: { ...before, ...changes }, requestId });
        return rows[0];
      });
    } catch (error) {
      if (error.code === '23505') throw conflict('Un type actif porte déjà ce nom.', 'CONSIGNMENT_TYPE_DUPLICATE');
      throw error;
    }
  }

  async function archiverType(venueId, typeId, { actor, requestId = '' } = {}) {
    const id = identifiant(typeId, 'Type de consigne');
    return withTransaction(pool, async (db) => {
      const { rows } = await db.query(
        `UPDATE consignment_types SET is_active=false,updated_at=now()
          WHERE venue_id=$1 AND id=$2 AND is_active
          RETURNING id,name,is_active,updated_at`, [venueId, id]);
      if (!rows.length) {
        const current = (await db.query(
          `SELECT id,name,is_active,updated_at FROM consignment_types WHERE venue_id=$1 AND id=$2`, [venueId, id])).rows[0];
        if (!current) throw notFound('Type de consigne introuvable dans cet établissement.', 'CONSIGNMENT_TYPE_NOT_FOUND');
        return current;
      }
      const type = rows[0];
      await auditer(db, { venueId, actor, action: 'consignment.type_archived', entityId: id,
        summary: `Type de consigne « ${type.name} » archivé. Les opérations historiques sont conservées.`, after: type, requestId });
      return type;
    });
  }

  // Le code protégé ne voyage ni dans une URL ni dans l'historique navigateur.
  async function trouverReferenceParCode(venueId, code, actorId) {
    const normalized=String(code||'').trim().toUpperCase();
    if(!WITHDRAWAL_CODE.test(normalized)) throw badRequest('Code de retrait invalide.');
    const result=await withTransaction(pool,async db=>{
      await db.query('INSERT INTO consignment_withdrawal_attempts(venue_id,actor_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',[venueId,actorId]);
      const {rows:[attempt]}=await db.query('SELECT failures,reset_at>now() AS active FROM consignment_withdrawal_attempts WHERE venue_id=$1 AND actor_id=$2 FOR UPDATE',[venueId,actorId]);
      if(attempt.active&&attempt.failures>=5)return {locked:true};
      const {rows:[row]}=await db.query(`SELECT d.public_code FROM consignment_withdrawal_credentials c
        JOIN consignment_transactions d ON d.id=c.deposit_id AND d.venue_id=$1
        WHERE c.code_hash=$2 AND c.expires_at>now() AND c.consumed_at IS NULL`,[venueId,hashCode(normalized)]);
      if(row)return {reference:row.public_code};
      await db.query(`UPDATE consignment_withdrawal_attempts SET failures=$3,
        reset_at=CASE WHEN $3=5 OR reset_at<=now() THEN now()+interval '15 minutes' ELSE reset_at END
        WHERE venue_id=$1 AND actor_id=$2`,[venueId,actorId,attempt.active?attempt.failures+1:1]);
      return {};
    });
    if(result.locked)throw tooMany('Trop de tentatives. Réessayez dans 15 minutes.','CONSIGNMENT_WITHDRAWAL_LOCKED');
    if(!result.reference)throw notFound('Code de retrait invalide, expiré ou déjà utilisé.','CONSIGNMENT_INVALID_WITHDRAWAL_CODE');
    return result;
  }

  async function listerSoldes(venueId, { search = '', typeId = null, includeClosed = false, limit: requested = 100 } = {}) {
    const type = typeId ? identifiant(typeId, 'Type de consigne') : null;
    const recherche = texte(search, 120);
    const taille = limite(requested, 100, 300);
    const { rows } = await pool.query(
      `SELECT d.id AS deposit_id,d.venue_id,d.type_id,t.name AS type_name,t.unit_label,t.cash_xof,d.public_code,
              d.party_name,d.party_phone,d.quantity AS quantity_deposited,
              COALESCE(sum(r.quantity),0)::int AS quantity_returned,
              (d.quantity-COALESCE(sum(r.quantity),0))::int AS quantity_outstanding,
              d.unit_deposit_xof,d.total_xof AS deposit_total_xof,
              ((d.quantity-COALESCE(sum(r.quantity),0))::bigint*d.unit_deposit_xof) AS outstanding_xof,
              d.note,d.items_description,d.created_at AS deposited_at,count(r.id)::int AS returns_count
         FROM consignment_transactions d
         JOIN consignment_types t ON t.id=d.type_id AND t.venue_id=d.venue_id
         LEFT JOIN consignment_transactions r ON r.source_deposit_id=d.id AND r.direction='return'
        WHERE d.venue_id=$1 AND d.direction='deposit' AND NOT EXISTS (SELECT 1 FROM consignment_cancellations c WHERE c.deposit_id=d.id)
          AND ($2::uuid IS NULL OR d.type_id=$2)
          AND ($3::text='' OR d.party_name ILIKE '%' || $3 || '%' OR d.party_phone ILIKE '%' || $3 || '%'
               OR d.items_description ILIKE '%' || $3 || '%' OR d.public_code ILIKE '%' || $3 || '%')
        GROUP BY d.id,t.name,t.unit_label,t.cash_xof
       HAVING $4::boolean OR d.quantity>COALESCE(sum(r.quantity),0)
        ORDER BY d.created_at DESC,d.id DESC LIMIT $5`, [venueId, type, recherche, Boolean(includeClosed), taille]);
    return rows;
  }

  async function listerTransactions(venueId, { search = '', typeId = null, direction = '', limit: requested = 100 } = {}) {
    const type = typeId ? identifiant(typeId, 'Type de consigne') : null;
    const recherche = texte(search, 120);
    const sens = ['deposit', 'return'].includes(direction) ? direction : '';
    const taille = limite(requested, 100, 300);
    const { rows } = await pool.query(
      `SELECT x.id,x.type_id,t.name AS type_name,t.unit_label,x.direction,x.source_deposit_id,
              x.public_code,source.public_code AS source_deposit_code, COALESCE(source.items_description,x.items_description) AS items_description,
              x.quantity,x.unit_deposit_xof,x.total_xof,x.party_name,x.party_phone,x.note,x.actor_id,x.created_at,
              u.display_name AS actor_name,
              source.created_at AS source_deposit_at
         FROM consignment_transactions x
         JOIN consignment_types t ON t.id=x.type_id AND t.venue_id=x.venue_id
         LEFT JOIN users u ON u.id=x.actor_id
         LEFT JOIN consignment_transactions source ON source.id=x.source_deposit_id AND source.venue_id=x.venue_id
        WHERE x.venue_id=$1 AND ($2::uuid IS NULL OR x.type_id=$2)
          AND ($3::text='' OR x.direction=$3)
          AND ($4::text='' OR x.party_name ILIKE '%' || $4 || '%' OR x.party_phone ILIKE '%' || $4 || '%'
               OR COALESCE(source.items_description,x.items_description) ILIKE '%' || $4 || '%' OR x.public_code ILIKE '%' || $4 || '%' OR source.public_code ILIKE '%' || $4 || '%')
        ORDER BY x.created_at DESC,x.id DESC LIMIT $5`, [venueId, type, sens, recherche, taille]);
    return rows;
  }

  async function trouverCle(db, venueId, key) {
    const { rows } = await db.query(
      `SELECT id,direction,type_id,source_deposit_id,quantity,party_name,party_phone,note,items_description
         FROM consignment_transactions WHERE venue_id=$1 AND idempotency_key=$2`, [venueId, key]);
    return rows[0] || null;
  }

  function verifierRejeu(existing, expected) {
    if (!existing) return false;
    const same = existing.direction === expected.direction
      && (expected.typeId === undefined || String(existing.type_id || '') === String(expected.typeId))
      && String(existing.source_deposit_id || '') === String(expected.sourceDepositId || '')
      && Number(existing.quantity) === Number(expected.quantity)
      && (expected.partyName === undefined || String(existing.party_name || '') === String(expected.partyName))
      && (expected.partyPhone === undefined || String(existing.party_phone || '') === String(expected.partyPhone))
      && (expected.itemsDescription === undefined || existing.items_description === expected.itemsDescription)
      && String(existing.note || '') === String(expected.note || '');
    if (!same) throw conflict('Cette clé a déjà servi pour une autre opération de consignation.', 'CONSIGNMENT_IDEMPOTENCY_REUSED');
    return true;
  }

  async function creerDepot(venueId, input = {}, { actor, requestId = '' } = {}) {
    const cash = input.kind === 'cash';
    if (cash && input.currency !== 'XOF') throw badRequest('Seul le franc CFA (XOF) est pris en charge.');
    const free = input.kind === 'free_items';
    const itemsDescription=free && typeof input.itemsDescription==='string' ? input.itemsDescription.trim() : '';
    if(free && (!itemsDescription || itemsDescription.length>1000))throw badRequest('Décrivez les articles et leurs quantités (1 000 caractères maximum).');
    const itemType = (cash || free) ? null : identifiant(input.typeId ?? input.type_id, 'Type de consigne');
    const quantity = cash ? quantite(input.amount, 'somme consignée', MAX_DEPOSIT_XOF) : free ? quantite(input.quantity ?? 1) : quantite(input.quantity);
    const idempotencyKey = cleIdempotence(input.idempotencyKey ?? input.idempotency_key);
    const partyName = texte(input.partyName ?? input.party_name, 120);
    const partyPhone = texte(input.partyPhone ?? input.party_phone, 32);
    const note = texte(input.note, 1000);
    if (partyName && partyName.length < 2) throw badRequest('Le nom du client doit contenir au moins 2 caractères.', 'CONSIGNMENT_PARTY_NAME');
    if (partyPhone && !PHONE.test(partyPhone)) throw badRequest('Le téléphone du client est invalide.', 'CONSIGNMENT_PARTY_PHONE');

    return withTransaction(pool, async (db) => {
      if (cash) await db.query(`INSERT INTO consignment_types(venue_id,name,unit_label,deposit_xof,is_active,cash_xof) VALUES ($1,'Argent consigné','FCFA',1,false,true) ON CONFLICT(venue_id) WHERE cash_xof DO NOTHING`,[venueId]);
      if(free)await db.query(`INSERT INTO consignment_types(venue_id,name,unit_label,deposit_xof,is_active,free_items) VALUES($1,'Articles (description libre)','lot',0,false,true) ON CONFLICT(venue_id) WHERE free_items DO NOTHING`,[venueId]);
      const typeId = free ? (await db.query('SELECT id FROM consignment_types WHERE venue_id=$1 AND free_items',[venueId])).rows[0].id : cash ? (await db.query('SELECT id FROM consignment_types WHERE venue_id=$1 AND cash_xof',[venueId])).rows[0].id : itemType;
      const expected = { direction: 'deposit', typeId, quantity, partyName, partyPhone, note, itemsDescription };
      const existing = await trouverCle(db, venueId, idempotencyKey);
      if (verifierRejeu(existing, expected)) {
        return { duplicate: true, transaction: await lireTransaction(venueId, existing.id, db) };
      }
      const type = (await db.query(
        `SELECT id,name,unit_label,deposit_xof FROM consignment_types
          WHERE venue_id=$1 AND id=$2 AND (is_active OR ($3 AND cash_xof) OR ($4 AND free_items)) FOR UPDATE`, [venueId, typeId, cash, free])).rows[0];
      if (!type) throw notFound('Type de consigne actif introuvable dans cet établissement.', 'CONSIGNMENT_TYPE_NOT_FOUND');
      const total = BigInt(quantity) * BigInt(type.deposit_xof);
      if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw badRequest('Le montant total dépasse la limite prise en charge.', 'CONSIGNMENT_TOTAL');
      let publicCode; let inserted;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        publicCode = crypto.randomBytes(8).toString('hex').toUpperCase();
        // Une violation d’unicité met la transaction PostgreSQL en état d’échec, même si
        // l’exception est interceptée en JavaScript. Le savepoint permet de retenter proprement
        // le seul cas de collision du code client, sans annuler le dépôt ni perdre l’idempotence.
        const savepoint = 'consignment_public_code_attempt';
        await db.query(`SAVEPOINT ${savepoint}`);
        try {
          inserted = await db.query(
            `INSERT INTO consignment_transactions
               (venue_id,type_id,direction,quantity,unit_deposit_xof,total_xof,party_name,party_phone,
                idempotency_key,public_code,note,actor_id,items_description)
             VALUES ($1,$2,'deposit',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
             ON CONFLICT (venue_id,idempotency_key) WHERE (idempotency_key <> '') DO NOTHING
             RETURNING id`, [venueId, typeId, quantity, type.deposit_xof, total.toString(), partyName, partyPhone,
              idempotencyKey, publicCode, note, actor?.userId || null, itemsDescription]);
          await db.query(`RELEASE SAVEPOINT ${savepoint}`);
          break;
        } catch (error) {
          await db.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
          await db.query(`RELEASE SAVEPOINT ${savepoint}`);
          if (error.code === '23505' && error.constraint === 'consignment_transactions_public_code_uidx') {
            if (attempt < 2) continue;
            throw conflict('Impossible de générer un code client unique. Réessayez le dépôt.', 'CONSIGNMENT_CODE_COLLISION');
          }
          throw error;
        }
      }
      if (!inserted.rows.length) {
        const raced = await trouverCle(db, venueId, idempotencyKey);
        if (!verifierRejeu(raced, expected)) throw conflict('La consignation n’a pas pu être enregistrée.', 'CONSIGNMENT_IDEMPOTENCY_RACE');
        return { duplicate: true, transaction: await lireTransaction(venueId, raced.id, db) };
      }
      const id = inserted.rows[0].id;
      const credentialIssued = (cash || input.secureWithdrawal === true) ? await emettreCode(db, id) : {withdrawalCode:null};
      await auditer(db, { venueId, actor, action: 'consignment.deposit_created', entityId: id,
        summary: `Dépôt de ${quantity} ${type.unit_label} « ${type.name} » ${partyName ? `pour ${partyName}` : 'sans nom de client'}.`,
        after: { typeId, typeName: type.name, quantity, unitDepositXof: type.deposit_xof, totalXof: total.toString(),
          publicCode, partyName, partyPhone }, requestId });
      return { duplicate: false, ...credentialIssued, transaction: await lireTransaction(venueId, id, db) };
    });
  }

  async function creerRestitution(venueId, depositId, input = {}, { actor, requestId = '' } = {}) {
    const sourceDepositId = identifiant(depositId, 'Dépôt d’origine');
    const quantity = quantite(input.quantity, 'quantité restituée', MAX_DEPOSIT_XOF);
    const idempotencyKey = cleIdempotence(input.idempotencyKey ?? input.idempotency_key);
    const note = texte(input.note, 1000);
    const result = await withTransaction(pool, async (db) => {
      const expected = { direction: 'return', sourceDepositId, quantity, note };
      const existing = await trouverCle(db, venueId, idempotencyKey);
      if (verifierRejeu(existing, expected)) {
        return { duplicate: true, transaction: await lireTransaction(venueId, existing.id, db) };
      }
      const source = (await db.query(
        `SELECT d.id,d.type_id,d.quantity,d.unit_deposit_xof,d.total_xof,d.party_name,d.party_phone,
                t.name AS type_name,t.unit_label,t.cash_xof
           FROM consignment_transactions d
           JOIN consignment_types t ON t.id=d.type_id AND t.venue_id=d.venue_id
          WHERE d.venue_id=$1 AND d.id=$2 AND d.direction='deposit' FOR UPDATE OF d`,
        [venueId, sourceDepositId])).rows[0];
      if (source && !source.cash_xof && quantity > MAX_QUANTITY) throw badRequest('Quantité d’articles trop élevée.', 'CONSIGNMENT_QUANTITY');
      if (!source) throw notFound('Dépôt d’origine introuvable dans cet établissement.', 'CONSIGNMENT_DEPOSIT_NOT_FOUND');
      // Une reprise concurrente peut avoir attendu ce verrou après le premier contrôle de clé.
      // Relire la clé maintenant garantit qu'un retry réussi reste un no-op, même si le solde a baissé.
      const concurrentReplay = await trouverCle(db, venueId, idempotencyKey);
      if (verifierRejeu(concurrentReplay, expected)) {
        return { duplicate: true, transaction: await lireTransaction(venueId, concurrentReplay.id, db) };
      }
      await verifierNonAnnule(db,sourceDepositId);
      const credential = (await db.query(`SELECT code_hash, consumed_at, expires_at>now() AS valid
        FROM consignment_withdrawal_credentials WHERE deposit_id=$1`, [sourceDepositId])).rows[0];
      if (credential) {
        await db.query(`INSERT INTO consignment_withdrawal_attempts(venue_id,actor_id)
          VALUES ($1,$2) ON CONFLICT DO NOTHING`, [venueId,actor.userId]);
        const {rows:[attempts]}=await db.query(`SELECT failures, reset_at > now() AS active
          FROM consignment_withdrawal_attempts WHERE venue_id=$1 AND actor_id=$2 FOR UPDATE`,[venueId,actor.userId]);
        if (attempts.active && attempts.failures >= 5) return { withdrawalError: 'locked' };
        const code = String(input.withdrawalCode || '').trim().toUpperCase();
        if (!WITHDRAWAL_CODE.test(code) || credential.consumed_at || !credential.valid ||
          !crypto.timingSafeEqual(Buffer.from(credential.code_hash, 'hex'), Buffer.from(hashCode(code), 'hex'))) {
          await db.query(`UPDATE consignment_withdrawal_attempts SET failures=$3,
            reset_at=CASE WHEN $3=5 OR reset_at<=now() THEN now()+interval '15 minutes' ELSE reset_at END
            WHERE venue_id=$1 AND actor_id=$2`,[venueId,actor.userId,attempts.active ? attempts.failures+1 : 1]);
          return { withdrawalError: 'invalid' };
        }
      }
      const returned = Number((await db.query(
        `SELECT COALESCE(sum(quantity),0)::int AS quantity FROM consignment_transactions
          WHERE venue_id=$1 AND source_deposit_id=$2 AND direction='return'`, [venueId, sourceDepositId])).rows[0].quantity);
      const remaining = Number(source.quantity) - returned;
      if (credential && quantity < remaining && (await db.query("SELECT value FROM platform_settings WHERE key='consignment.allow_partial'")).rows[0]?.value === false) {
        throw conflict('Le retrait partiel est désactivé par le PDG.', 'CONSIGNMENT_PARTIAL_DISABLED');
      }
      if (quantity > remaining) throw conflict(`La restitution dépasse le solde disponible (${remaining} ${source.unit_label}).`, 'CONSIGNMENT_RETURN_EXCEEDS_BALANCE');
      const total = BigInt(quantity) * BigInt(source.unit_deposit_xof);
      if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw conflict('Le montant de restitution dépasse la limite prise en charge.', 'CONSIGNMENT_TOTAL');
      const inserted = await db.query(
        `INSERT INTO consignment_transactions
           (venue_id,type_id,direction,source_deposit_id,quantity,unit_deposit_xof,total_xof,
            party_name,party_phone,idempotency_key,note,actor_id)
         VALUES ($1,$2,'return',$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (venue_id,idempotency_key) WHERE (idempotency_key <> '') DO NOTHING
         RETURNING id`, [venueId, source.type_id, sourceDepositId, quantity, source.unit_deposit_xof,
          total.toString(), source.party_name, source.party_phone, idempotencyKey, note, actor?.userId || null]);
      if (!inserted.rows.length) {
        const raced = await trouverCle(db, venueId, idempotencyKey);
        if (!verifierRejeu(raced, expected)) throw conflict('La restitution n’a pas pu être enregistrée.', 'CONSIGNMENT_IDEMPOTENCY_RACE');
        return { duplicate: true, transaction: await lireTransaction(venueId, raced.id, db) };
      }
      const id = inserted.rows[0].id;
      let credentialIssued = {withdrawalCode:null};
      if (credential) {
        if (quantity < remaining) credentialIssued = await emettreCode(db, sourceDepositId);
        else await db.query('UPDATE consignment_withdrawal_credentials SET consumed_at=now() WHERE deposit_id=$1', [sourceDepositId]);
      }
      await auditer(db, { venueId, actor, action: 'consignment.return_created', entityId: id,
        summary: `Restitution de ${quantity} ${source.unit_label} « ${source.type_name} » ${source.party_name ? `par ${source.party_name}` : 'sans nom de client'}.`,
        after: { sourceDepositId, typeId: source.type_id, quantity, unitDepositXof: source.unit_deposit_xof,
          totalXof: total.toString(), partyName: source.party_name }, requestId });
      return { duplicate: false, ...credentialIssued, transaction: await lireTransaction(venueId, id, db) };
    });
    if (result.withdrawalError === 'locked') throw tooMany('Trop de tentatives. Réessayez dans 15 minutes.', 'CONSIGNMENT_WITHDRAWAL_LOCKED');
    if (result.withdrawalError === 'invalid') throw conflict('Code de retrait invalide, expiré ou déjà utilisé.', 'CONSIGNMENT_INVALID_WITHDRAWAL_CODE');
    return result;
  }

  async function verifierNonAnnule(db,id) {
    if ((await db.query('SELECT 1 FROM consignment_cancellations WHERE deposit_id=$1',[id])).rowCount)
      throw conflict('Ce dépôt a été annulé.','CONSIGNMENT_CANCELLED');
  }

  async function annulerDepot(venueId,depositId,input,{actor,requestId=''}) {
    const id=identifiant(depositId,'Dépôt'),motif=texte(input.motif,500);
    if(motif.length<5||input.noCustody!==true)throw badRequest('Confirmez qu’aucun bien ni argent n’est détenu et indiquez le motif.');
    return withTransaction(pool,async db=>{
      const d=await db.query(`SELECT d.id FROM consignment_transactions d WHERE d.venue_id=$1 AND d.id=$2 AND d.direction='deposit' FOR UPDATE`,[venueId,id]);
      if(!d.rowCount)throw notFound('Dépôt introuvable.');
      await verifierNonAnnule(db,id);
      if((await db.query(`SELECT 1 FROM consignment_transactions WHERE venue_id=$1 AND source_deposit_id=$2 AND direction='return'`,[venueId,id])).rowCount)throw conflict('Un dépôt déjà partiellement restitué ne peut pas être annulé.');
      await db.query('INSERT INTO consignment_cancellations(deposit_id,actor_id,reason) VALUES ($1,$2,$3)',[id,actor.userId,motif]);
      await db.query('UPDATE consignment_withdrawal_credentials SET consumed_at=now() WHERE deposit_id=$1',[id]);
      await auditer(db,{venueId,actor,action:'consignment.deposit_cancelled',entityId:id,summary:'Dépôt erroné annulé sans mouvement de biens ni de caisse.',after:{motif},requestId});
      return {cancelled:true};
    });
  }

  async function renouvelerCode(venueId,depositId,input,{actor,requestId=''}) {
    const id=identifiant(depositId,'Dépôt'), motif=texte(input.motif,500);
    if(motif.length<5)throw badRequest('Un motif d’au moins 5 caractères est obligatoire.');
    return withTransaction(pool,async db=>{
      const {rows:[d]}=await db.query(`SELECT d.id FROM consignment_transactions d WHERE d.venue_id=$1 AND d.id=$2 AND d.direction='deposit' FOR UPDATE`,[venueId,id]);
      if(!d)throw notFound('Dépôt introuvable.');
      await verifierNonAnnule(db,id);
      // Relire après le verrou : une restitution concurrente a pu être validée pendant l’attente.
      const {rows:[balance]}=await db.query(`SELECT d.quantity-COALESCE(sum(r.quantity),0) AS remaining FROM consignment_transactions d LEFT JOIN consignment_transactions r ON r.source_deposit_id=d.id AND r.direction='return' WHERE d.id=$1 GROUP BY d.id`,[id]);
      const remaining=Number(balance.remaining);
      if(remaining<=0)throw conflict('Ce dépôt est déjà soldé.');
      const issued=await emettreCode(db,id);
      await auditer(db,{venueId,actor,action:'consignment.code_reissued',entityId:id,summary:'Code de retrait renouvelé par un responsable.',after:{motif,remaining},requestId});
      return {...issued,remaining,transaction:await lireTransaction(venueId,id,db)};
    });
  }

  return { listerTypes, creerType, modifierType, archiverType, listerSoldes,
    listerTransactions, annulerDepot, renouvelerCode, trouverReferenceParCode, creerDepot, creerRestitution, lireTransaction };
}

module.exports = { createConsignmentService };
