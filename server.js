const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, 'data.json');

app.use(express.json());
app.use(express.static(__dirname));

// Oggolow in Frontend-ka uu la hadlo server-kan
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Content-Type, x-tenant-id');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE');
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

// Xogta bilowga ah haddii uusan jirin data.json
const defaultDb = {
  tenants: {
    'dukaan-a': { id: 'dukaan-a', name: 'Dukaan A', active: true },
    'dukaan-b': { id: 'dukaan-b', name: 'Dukaan B', active: false }
  },
  storeData: {
    'dukaan-a': {
      products: [{ id: 1, name: 'Bariis 25kg', price: 22, qty: 10 }],
      sales: [],
      debts: []
    },
    'dukaan-b': {
      products: [],
      sales: [],
      debts: []
    }
  }
};

function loadDb() {
  try {
    if (!fs.existsSync(DATA_FILE)) {
      fs.writeFileSync(DATA_FILE, JSON.stringify(defaultDb, null, 2), 'utf8');
      return JSON.parse(JSON.stringify(defaultDb));
    }
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      tenants: parsed.tenants || {},
      storeData: parsed.storeData || {}
    };
  } catch (err) {
    console.error('Qalad ayaa ka dhacay akhrinta data.json:', err);
    return JSON.parse(JSON.stringify(defaultDb));
  }
}

let db = loadDb();

function saveDb() {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2), 'utf8');
  } catch (err) {
    console.error('Qalad ayaa ka dhacay keydinta data.json:', err);
  }
}

function ensureStoreData(tenantId) {
  if (!db.storeData[tenantId]) {
    db.storeData[tenantId] = { products: [], sales: [], debts: [] };
  }
  return db.storeData[tenantId];
}

// Middleware hubiya in dukaanku jiro oo uu furan yahay
function checkTenant(req, res, next) {
  const rawHeader = req.headers['x-tenant-id'];
  const tenantId = typeof rawHeader === 'string' ? rawHeader.trim().toLowerCase() : '';

  if (!tenantId || !db.tenants[tenantId]) {
    return res.status(401).json({ error: 'Koontadan lama aqoonsan.' });
  }
  if (!db.tenants[tenantId].active) {
    return res.status(403).json({ error: 'Adeegga dukaankan waa ka xiran yahay.' });
  }

  req.tenantId = tenantId;
  req.tenant = db.tenants[tenantId];
  req.store = ensureStoreData(tenantId);
  next();
}

// --- ROUTES-KA DUKAANKA ---

app.get('/dashboard', checkTenant, (req, res) => {
  const totalSalesAmount = req.store.sales.reduce((sum, s) => sum + Number(s.total || 0), 0);
  const unpaidDebtsAmount = req.store.debts
    .filter((d) => !d.paid)
    .reduce((sum, d) => sum + Number(d.amount || 0), 0);

  res.json({
    message: `Ku soo dhawaaw dashboard-ka ${req.tenant.name}`,
    tenantId: req.tenantId,
    tenantName: req.tenant.name,
    totalProducts: req.store.products.length,
    totalSalesCount: req.store.sales.length,
    totalSalesAmount,
    unpaidDebtsAmount
  });
});

app.get('/store-data', checkTenant, (req, res) => {
  res.json({
    tenant: req.tenant,
    products: req.store.products,
    sales: req.store.sales,
    debts: req.store.debts
  });
});

// Alaabta (Inventory)
app.get('/products', checkTenant, (req, res) => {
  res.json(req.store.products);
});

app.post('/products', checkTenant, (req, res) => {
  const { name, price, qty } = req.body;
  if (!name || price == null) {
    return res.status(400).json({ error: 'Fadlan geli magaca iyo qiimaha alaabta.' });
  }
  const product = {
    id: Date.now(),
    name: String(name).trim(),
    price: Number(price),
    qty: Number(qty) || 0
  };
  req.store.products.push(product);
  saveDb();
  res.status(201).json(product);
});

app.delete('/products/:id', checkTenant, (req, res) => {
  const id = Number(req.params.id);
  const index = req.store.products.findIndex((p) => p.id === id);
  if (index === -1) {
    return res.status(404).json({ error: 'Alaabtan lama helin.' });
  }
  const [deleted] = req.store.products.splice(index, 1);
  saveDb();
  res.json({ message: 'Alaabta waa la tirtiray.', deleted });
});

// Iibka (Sales)
app.get('/sales', checkTenant, (req, res) => {
  res.json(req.store.sales);
});

app.post('/sales', checkTenant, (req, res) => {
  const { productId, qty } = req.body;
  const soldQty = Number(qty) || 1;
  const product = req.store.products.find((p) => p.id === Number(productId));

  if (!product) {
    return res.status(404).json({ error: 'Alaabtan lama helin.' });
  }
  if (soldQty <= 0) {
    return res.status(400).json({ error: 'Xaddiga la iibinayo waa inuu ka weynaado eber.' });
  }
  if (product.qty < soldQty) {
    return res.status(400).json({ error: 'Xaddiga bakhaarka kuma filna iibkan.' });
  }

  product.qty -= soldQty;
  const sale = {
    id: Date.now(),
    productId: product.id,
    productName: product.name,
    qty: soldQty,
    unitPrice: product.price,
    total: product.price * soldQty,
    date: new Date().toISOString()
  };
  req.store.sales.push(sale);
  saveDb();
  res.status(201).json(sale);
});

// Deymaha (Debts)
app.get('/debts', checkTenant, (req, res) => {
  res.json(req.store.debts);
});

app.post('/debts', checkTenant, (req, res) => {
  const { customerName, phone, amount, note } = req.body;
  if (!customerName || amount == null) {
    return res.status(400).json({ error: 'Fadlan geli magaca macmiilka iyo lacagta deynta.' });
  }
  const debt = {
    id: Date.now(),
    customerName: String(customerName).trim(),
    phone: phone ? String(phone).trim() : '',
    amount: Number(amount),
    note: note ? String(note).trim() : '',
    paid: false,
    date: new Date().toISOString()
  };
  req.store.debts.push(debt);
  saveDb();
  res.status(201).json(debt);
});

app.patch('/debts/:id/pay', checkTenant, (req, res) => {
  const debt = req.store.debts.find((d) => d.id === Number(req.params.id));
  if (!debt) {
    return res.status(404).json({ error: 'Deyntan lama helin.' });
  }
  debt.paid = req.body.paid !== undefined ? Boolean(req.body.paid) : true;
  saveDb();
  res.json({ message: 'Xaaladda deynta waa la cusboonaysiiyay.', debt });
});

// --- ADMIN: FURITAANKA & XIRITAANKA DUKAAMADA ---

app.get('/admin/tenants', (req, res) => {
  res.json(Object.values(db.tenants));
});

app.post('/admin/tenants', (req, res) => {
  const { id, name } = req.body;
  if (!id || !name) {
    return res.status(400).json({ error: 'ID iyo magaca dukaanka ayaa loo baahan yahay.' });
  }
  const cleanId = String(id).trim().toLowerCase();
  if (db.tenants[cleanId]) {
    return res.status(409).json({ error: 'ID-gan horay ayaa loo isticmaalay.' });
  }

  db.tenants[cleanId] = { id: cleanId, name: String(name).trim(), active: true };
  ensureStoreData(cleanId);
  saveDb();
  res.status(201).json({ message: 'Dukaan cusub waa la abuuray.', tenant: db.tenants[cleanId] });
});

app.patch('/admin/tenants/:id/status', (req, res) => {
  const cleanId = String(req.params.id).trim().toLowerCase();
  const tenant = db.tenants[cleanId];
  if (!tenant) {
    return res.status(404).json({ error: 'Dukaanka lama helin.' });
  }
  tenant.active = Boolean(req.body.active);
  saveDb();
  res.json({ message: `Xaaladda ${tenant.name} waa la beddelay.`, tenant });
});

app.listen(PORT, () => {
  console.log(`Server-ka wuxuu ka shaqaynayaa http://localhost:${PORT}`);
});