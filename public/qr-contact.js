'use strict';
(function(root){
 function phone(value,plan){
  const s=String(value||'').trim();if(!/^(?:\+|00)?[0-9 .()\-]+$/.test(s))return false;
  let d=s.replace(/\D/g,'');const intl=s.startsWith('+')||s.startsWith('00');
  if(intl){if(!plan)return false;if(s.startsWith('00'))d=d.slice(2);if(!d.startsWith(plan[0]))return false;d=d.slice(plan[0].length);}
  if(!plan)return d.length>=6&&d.length<=15;
  return plan[1].includes(d.length)||(!intl&&!!plan[2]&&d.startsWith(plan[2])&&plan[1].includes(d.length-plan[2].length));
 }
 function message(plan){const lengths=plan&&[...new Set(plan[1].map(n=>n+(plan[2]||'').length))];return lengths?.length?`Indiquez un numéro de téléphone de ${lengths.join(' ou ')} chiffres.`:'Indiquez un numéro de téléphone valide.';}
 function name(value){return typeof value==='string'&&value.trim().length<=80&&/\p{L}/u.test(value);}
 const api={phone,message,name};if(typeof module==='object')module.exports=api;else root.QRContact=api;
})(globalThis);
