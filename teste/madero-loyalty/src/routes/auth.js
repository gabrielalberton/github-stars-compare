const express = require('express');
const bcrypt = require('bcrypt');
const { v4: uuid } = require('uuid');
const { getDb, get } = require('../utils/db');

const router = express.Router();

router.get('/login', (req, res) => {
  if (req.session.user) return res.redirect('/dashboard');
  res.render('login');
});

router.post('/login', async (req, res) => {
  const { email, password } = req.body;
  const db = getDb();
  try {
    const user = await get(db, 'SELECT * FROM users WHERE email = ?', [email]);
    if (!user) return res.render('login', { error: 'Credenciais inválidas' });
    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) return res.render('login', { error: 'Credenciais inválidas' });
    req.session.user = { id: user.id, name: user.name, email: user.email, is_admin: !!user.is_admin };
    res.redirect('/dashboard');
  } catch (e) {
    res.render('login', { error: 'Erro ao entrar' });
  } finally {
    db.close();
  }
});

router.get('/register', (req, res) => {
  if (req.session.user) return res.redirect('/dashboard');
  res.render('register');
});

router.post('/register', async (req, res) => {
  const { name, email, password } = req.body;
  const db = getDb();
  try {
    const exists = await get(db, 'SELECT id FROM users WHERE email = ?', [email]);
    if (exists) return res.render('register', { error: 'Email já cadastrado' });
    const hash = await bcrypt.hash(password, 10);
    await new Promise((resolve, reject) => {
      db.run('INSERT INTO users (id, name, email, password_hash) VALUES (?, ?, ?, ?)', [uuid(), name, email, hash], (err) => (err ? reject(err) : resolve()));
    });
    res.redirect('/login');
  } catch (e) {
    res.render('register', { error: 'Erro ao cadastrar' });
  } finally {
    db.close();
  }
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.redirect('/');
  });
});

module.exports = router;

