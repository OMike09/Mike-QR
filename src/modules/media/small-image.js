'use strict';
function smallImage(value) {
  if (typeof value !== 'string' || value.length > 140000) return '';
  const match = /^data:image\/(png|jpeg|webp);base64,([a-z0-9+/]+={0,2})$/i.exec(value);
  if (!match) return '';
  const b = Buffer.from(match[2], 'base64');
  const kind = match[1].toLowerCase();
  const valid = kind === 'png' ? b.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))
    : kind === 'jpeg' ? b.subarray(0,3).equals(Buffer.from('ffd8ff','hex'))
    : b.toString('ascii',0,4)==='RIFF' && b.toString('ascii',8,12)==='WEBP';
  return valid && b.length <= 100000 ? `data:image/${kind};base64,${b.toString('base64')}` : '';
}
module.exports={smallImage};
