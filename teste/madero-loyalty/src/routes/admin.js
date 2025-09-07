const express = require('express');
const { getDb, get, all } = require('../utils/db');
const { v4: uuid } = require('uuid');

const router = express.Router();

function ensureAdmin(req, res, next) {
  if (!req.session.user || !req.session.user.is_admin) return res.redirect('/login');
  next();
}

router.get('/', ensureAdmin, async (req, res) => {
  const db = getDb();
  try {
    const users = await all(db, 'SELECT id, name, email, is_admin FROM users ORDER BY created_at DESC LIMIT 50');
    const rewards = await all(db, 'SELECT * FROM rewards ORDER BY active DESC, points_cost ASC');
    const settings = await get(db, 'SELECT * FROM settings WHERE id = 1');
    res.render('admin', { users, rewards, settings, message: null });
  } finally { db.close(); }
});

router.post('/reward', ensureAdmin, async (req, res) => {
  const db = getDb();
  const { name, description, points_cost } = req.body;
  try {
    await new Promise((resolve, reject) => {
      db.run('INSERT INTO rewards (id, name, description, points_cost, active) VALUES (?,?,?,?,1)', [uuid(), name, description, Number(points_cost)], (e)=> e?reject(e):resolve());
    });
    res.redirect('/admin');
  } finally { db.close(); }
});

router.post('/reward/:id/toggle', ensureAdmin, async (req, res) => {
  const db = getDb();
  const id = req.params.id;
  try {
    const r = await get(db, 'SELECT active FROM rewards WHERE id = ?', [id]);
    if (r) {
      await new Promise((resolve, reject) => {
        db.run('UPDATE rewards SET active = ? WHERE id = ?', [r.active ? 0 : 1, id], (e)=> e?reject(e):resolve());
      });
    }
    res.redirect('/admin');
  } finally { db.close(); }
});

router.post('/credit', ensureAdmin, async (req, res) => {
  const db = getDb();
  const { email, amount_brl } = req.body;
  try {
    const user = await get(db, 'SELECT * FROM users WHERE email = ?', [email]);
    if (!user) return res.redirect('/admin');
    const settings = await get(db, 'SELECT * FROM settings WHERE id = 1');
    const points = Math.round((settings.points_per_brl || 1) * Number(amount_brl));
    const cashback = ((settings.cashback_percent || 5) / 100) * Number(amount_brl);
    await new Promise((resolve, reject) => {
      db.serialize(() => {
        db.run('BEGIN');
        db.run('INSERT INTO transactions (id, user_id, type, points, amount, description) VALUES (?,?,?,?,?,?)', [uuid(), user.id, 'earn', points, Number(amount_brl), `Compra credenciada R$${Number(amount_brl).toFixed(2)}`]);
        db.run('INSERT INTO transactions (id, user_id, type, points, amount, description) VALUES (?,?,?,?,?,?)', [uuid(), user.id, 'cashback', 0, cashback, `Cashback ${settings.cashback_percent}%`], (err)=>{
          if (err) { db.run('ROLLBACK'); reject(err); } else { db.run('COMMIT'); resolve(); }
        });
      });
    });
    res.redirect('/admin');
  } finally { db.close(); }
});

router.post('/settings', ensureAdmin, async (req, res) => {
  const db = getDb();
  const { points_per_brl, cashback_percent } = req.body;
  try {
    await new Promise((resolve, reject) => {
      db.run('UPDATE settings SET points_per_brl = ?, cashback_percent = ? WHERE id = 1', [Number(points_per_brl), Number(cashback_percent)], (e)=> e?reject(e):resolve());
    });
    res.redirect('/admin');
  } finally { db.close(); }
});

module.exports = router;

