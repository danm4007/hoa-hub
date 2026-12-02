const db = require('./db');
const modules = require('./modules');
db.migrate(modules).then((a) => { console.log(a.length ? 'Applied: ' + a.join(', ') : 'Up to date'); process.exit(0); })
  .catch((e) => { console.error(e); process.exit(1); });
