const express = require('express');
const { getDb, get, all } = require('../utils/db');

const router = express.Router();

function ensureAuth(req, res, next) {
  if (!req.session.user) return res.redirect('/login');
  next();
}

router.get('/dashboard', ensureAuth, async (req, res) => {
  const db = getDb();
  try {
    const userId = req.session.user.id;
    const balanceRow = await get(
      db,
      'SELECT COALESCE(SUM(CASE WHEN type = "earn" THEN points WHEN type = "redeem" THEN -points ELSE 0 END),0) as points FROM transactions WHERE user_id = ?',[userId]
    );
    const points = balanceRow?.points || 0;
    const rewards = await all(db, 'SELECT * FROM rewards WHERE active = 1 ORDER BY points_cost ASC');
    const txs = await all(db, 'SELECT * FROM transactions WHERE user_id = ? ORDER BY datetime(created_at) DESC LIMIT 20', [userId]);
    res.render('dashboard', { points, rewards, txs });
  } finally {
    db.close();
  }
});

router.post('/redeem/:rewardId', ensureAuth, async (req, res) => {
  const db = getDb();
  const userId = req.session.user.id;
  const rewardId = req.params.rewardId;
  try {
    const reward = await get(db, 'SELECT * FROM rewards WHERE id = ? AND active = 1', [rewardId]);
    if (!reward) return res.redirect('/dashboard');
    const bal = await get(
      db,
      'SELECT COALESCE(SUM(CASE WHEN type = "earn" THEN points WHEN type = "redeem" THEN -points ELSE 0 END),0) as points FROM transactions WHERE user_id = ?',[userId]
    );
    const currentPoints = bal?.points || 0;
    if (currentPoints < reward.points_cost) return res.redirect('/dashboard');
    const { v4: uuid } = require('uuid');
    await new Promise((resolve, reject) => {
      db.serialize(() => {
        db.run('BEGIN');
        db.run('INSERT INTO redemptions (id, user_id, reward_id, points_spent) VALUES (?,?,?,?)', [uuid(), userId, rewardId, reward.points_cost]);
        db.run('INSERT INTO transactions (id, user_id, type, points, amount, description) VALUES (?,?,?,?,?,?)', [uuid(), userId, 'redeem', reward.points_cost, 0, `Resgate: ${reward.name}`], (err) => {
          if (err) {
            db.run('ROLLBACK');
            reject(err);
          } else {
            db.run('COMMIT');
            resolve();
          }
        });
      });
    });
    res.redirect('/dashboard');
  } catch (e) {
    res.redirect('/dashboard');
  } finally {
    db.close();
  }
});

module.exports = router;

