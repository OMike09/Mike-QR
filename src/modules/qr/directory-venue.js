'use strict';
const FOOD=['bar','maquis','plein_air','restaurant'];
const STATES=['enabled','hidden','disabled'];
const eligible=type=>FOOD.includes(type);
const sourceEligible=v=>Boolean(v&&eligible(v.venue_type)&&v.hotel_directory_state==='enabled');
const passEligible=(v,revision)=>Boolean(v&&eligible(v.venue_type)&&v.status==='active'&&v.hotel_directory_state!=='disabled'&&v.hotel_directory_revision===revision);
module.exports={FOOD,STATES,eligible,sourceEligible,passEligible};
