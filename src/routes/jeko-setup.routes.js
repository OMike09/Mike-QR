'use strict';
const {badRequest,forbidden,unauthorized}=require('../http/http');
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
function registerJekoSetup(app,{venues}){
 app.get('/api/venues/:venueId/jeko/setup',async c=>{
  c.res.setHeader('Cache-Control','no-store');
  const a=c.auth?.access;
  if(!a)throw unauthorized();
  if(a.mustChangePassword)throw forbidden();
  if(!uuid.test(c.params.venueId))throw badRequest('Établissement invalide.');
  const venue=await venues.getVenueOr404(a,c.params.venueId);
  if(!venue.is_owner||!a.roles.includes('merchant'))throw forbidden('Configuration réservée au Marchant propriétaire.');
  return {data:{venueId:c.params.venueId,venueName:venue.name,provider:'jeko',status:'not_connected',setupAvailable:false,checkoutEnabled:false,payoutEnabled:false}};
 });
}
module.exports={registerJekoSetup};
