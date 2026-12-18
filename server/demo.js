// Sample members so the team can try the portal before Shopify is connected.
function rng(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

const FIRST = ['Aarav', 'Priya', 'Rohan', 'Ananya', 'Vikram', 'Meera', 'Arjun', 'Kavya', 'Siddharth', 'Neha', 'Karan', 'Ishita', 'Rahul', 'Pooja', 'Aditya', 'Sneha', 'Varun', 'Divya', 'Nikhil', 'Riya', 'Manish', 'Shruti', 'Harsh', 'Tanvi', 'Gaurav', 'Aditi', 'Kunal', 'Nisha', 'Amit', 'Swati'];
const LAST = ['Sharma', 'Patel', 'Iyer', 'Reddy', 'Mehta', 'Gupta', 'Nair', 'Singh', 'Kapoor', 'Joshi', 'Desai', 'Menon', 'Agarwal', 'Rao', 'Chopra'];
const CITIES = ['Mumbai, Maharashtra', 'Bengaluru, Karnataka', 'Delhi, Delhi', 'Pune, Maharashtra', 'Hyderabad, Telangana', 'Ahmedabad, Gujarat', 'Chennai, Tamil Nadu', 'Jaipur, Rajasthan'];
const PRODUCTS = [
  ['Gir Cow A2 Desi Ghee 1L', 3299],
  ['Gir Cow A2 Desi Ghee 500ml', 1749],
  ['Stone Pressed Groundnut Oil 1L', 549],
  ['Khapli Wheat Atta 5kg', 899],
  ['Mango Pickle 400g', 449],
  ['Immunity Booster Chyawanprash', 799],
  ['Healthy Breakfast Muesli', 499],
  ['Bilona Ghee Gift Box', 4499],
];
const PLANS = [['3 Months', 299, 3], ['6 Months', 649, 6], ['12 Months', 999, 12]];
const MEMBERSHIP_PRODUCT_ID = '9000000000001';

function makeDemo(today) {
  const r = rng(42);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const t = new Date(today + 'T06:00:00Z');
  const members = [];
  for (let i = 0; i < 36; i++) {
    const name = `${FIRST[i % FIRST.length]} ${pick(LAST)}`;
    const id = 'demo-' + (1001 + i);
    const joinDaysAgo = Math.floor(r() * 330) + 5;
    const join = new Date(t.getTime() - joinDaysAgo * 86400000);
    const plan = pick(PLANS);
    const memOrder = {
      id: String(70000 + i * 10),
      name: '#R' + (5000 + i * 7),
      date: join.toISOString(),
      cancelled: false,
      financialStatus: 'PAID',
      fulfillmentStatus: 'FULFILLED',
      total: plan[1],
      currency: 'INR',
      items: [{ title: 'Rosier Club Membership', variant: plan[0], qty: 1, sku: 'CLUB-' + plan[2], productId: MEMBERSHIP_PRODUCT_ID, amount: plan[1], isMembership: true }],
    };
    const orders = [memOrder];
    const big = i % 5 === 0 ? 3 : i % 3 === 0 ? 2 : 1;
    const nOrders = Math.floor(r() * 4 * big) + 1;
    for (let k = 0; k < nOrders; k++) {
      const d = new Date(join.getTime() + Math.floor(r() * joinDaysAgo) * 86400000);
      const items = [];
      const nItems = Math.floor(r() * 3) + 1;
      for (let j = 0; j < nItems; j++) {
        const p = pick(PRODUCTS);
        const qty = Math.floor(r() * 2 * big) + 1;
        items.push({ title: p[0], variant: '', qty, sku: '', productId: String(8000000000000 + PRODUCTS.indexOf(p)), amount: Math.round(p[1] * qty * 0.8), isMembership: false });
      }
      orders.push({
        id: String(70000 + i * 10 + k + 1),
        name: '#R' + (6000 + i * 13 + k),
        date: d.toISOString(),
        cancelled: r() < 0.04,
        financialStatus: 'PAID',
        fulfillmentStatus: r() < 0.85 ? 'FULFILLED' : 'UNFULFILLED',
        total: items.reduce((a, x) => a + x.amount, 0),
        currency: 'INR',
        items,
      });
    }
    // Birthdays: a handful in the next two weeks so the highlights show up.
    let dobDate;
    if (i < 6) dobDate = new Date(t.getTime() + (i * 2) * 86400000);
    else dobDate = new Date(Date.UTC(1965 + Math.floor(r() * 35), Math.floor(r() * 12), 1 + Math.floor(r() * 27)));
    const year = 1970 + Math.floor(r() * 30);
    const dob = i % 9 === 8 ? null : `${year}-${String(dobDate.getUTCMonth() + 1).padStart(2, '0')}-${String(dobDate.getUTCDate()).padStart(2, '0')}`;
    const first = name.split(' ')[0].toLowerCase();
    members.push({
      id,
      demo: true,
      customerGid: 'gid://shopify/Customer/' + id,
      name,
      email: `${first}.${i}@example.com`,
      phone: '+91 98' + String(10000000 + Math.floor(r() * 89999999)).slice(0, 8),
      city: pick(CITIES),
      tags: ['rosier-club'],
      dob,
      dobSource: dob ? 'order form' : null,
      memberships: [{ orderId: memOrder.id, orderName: memOrder.name, date: memOrder.date, productId: MEMBERSHIP_PRODUCT_ID, productTitle: 'Rosier Club Membership', variantTitle: plan[0], months: plan[2], amount: plan[1] }],
      orders,
      syncedAt: new Date().toISOString(),
    });
  }
  return members;
}

module.exports = { makeDemo };
