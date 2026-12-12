'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {capabilities,findType}=require('../src/modules/venues/type-registry');
test('un type futur hérite du socle de capacités sans les fonctions métier',async()=>{
 const pool={async query(sql,params){assert.match(sql,/WHERE code=\$1/);assert.deepEqual(params,['blanchisserie']);return {rows:[{code:'blanchisserie',profile:'common'}]};}};
 const type=await findType(pool,'blanchisserie');assert.deepEqual(type.capabilities,capabilities('common'));
 assert.ok(type.capabilities.includes('public_qr'));assert.ok(!type.capabilities.includes('tables'));assert.ok(!type.capabilities.includes('reservations'));
 assert.ok(capabilities('food_service').includes('tables'));assert.ok(capabilities('hotel').includes('reservations'));assert.equal(await findType(pool,'type invalide'),null);
});
