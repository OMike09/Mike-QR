'use strict';
window.HotelDates=Object.freeze({
  parts(value,zone){return Object.fromEntries(new Intl.DateTimeFormat('fr-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(value)).map(p=>[p.type,p.value]));},
  cle(value,zone){const p=this.parts(value,zone);return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;},
  instant(champ,zone){if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(champ))throw Error('Indiquez une date et une heure.');const local=Date.parse(champ+'Z');if(!Number.isFinite(local))throw Error('Date invalide.');let essai=local;for(let i=0;i<3;i++){const delta=local-Date.parse(this.cle(essai,zone)+'Z');if(!delta)break;essai+=delta;}if(this.cle(essai,zone)!==champ)throw Error('Cette heure n’existe pas dans le fuseau de l’hôtel.');return new Date(essai).toISOString().replace('.000','');},
  court(value,zone){return new Intl.DateTimeFormat('fr',{timeZone:zone,dateStyle:'short',timeStyle:'short'}).format(new Date(value));},
});
