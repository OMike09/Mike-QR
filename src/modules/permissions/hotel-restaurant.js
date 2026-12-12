'use strict';
// Un droit hôtelier distinct : ni encaissement, ni crédit, ni modification de la carte.
const permissions=new Set(['orders.view','orders.accept','orders.refuse','orders.update_status','tables.view','tables.release']);
module.exports={permissions};
