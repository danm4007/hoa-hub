// The module registry. Each module is a folder with:
//   index.js        { key, name, routes(router), alerts?(req), tick?(), onAssociationCreated?(aid),
//                     exportData?(aid, req), exportBlobs?(aid, req), publicRoutes?(router), sessionRoutes?(router),
//                     visible?(req) }
//   migrations/     .sql files applied once, in name order
// To add a feature (e.g. requests, rentals, vendors, voting), create a folder like these and add it below.
// Each HOA can turn modules on or off in Settings.
module.exports = [
  require('./meetings'),
  require('./invoices'),
  require('./dues'),
  require('./insurance'),
  require('./projects'),
  require('./threads'),
  require('./todos'),
  require('./parking'),
  require('./records'),
  require('./arc'), // after records: it files decisions in the vault
  require('./leasing'), // after records: its papers are filed in Rental & sale files
  require('./requests'), // after records: photos are filed in the vault
  require('./calendar'),
  require('./website'), // the public community website; reads the calendar and public records
  require('./quickbooks'), // after invoices: its migration adds columns to the invoices table
  require('./legal'),
];
