'use strict';
const { createHash } = require('node:crypto');
const short = token => typeof token === 'string' && /^[A-Z0-9]{6}$/.test(token);
const name = token => `md_tracking_${token}`;
const hash = value => createHash('sha256').update(value).digest('hex');
function proof(context, token) {
 const secret = short(token) && context.cookies?.[name(token)];
 return typeof secret === 'string' && /^[a-f0-9]{64}$/.test(secret) ? hash(secret) : null;
}
module.exports = { short, name, hash, proof };
