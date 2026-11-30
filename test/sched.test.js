const S = require('../sched.js'), assert = require('assert');
const MIN=60000, DAY=86400000;
let now = new Date(2026,10,30,10,0).getTime();
let c = S.newCard({id:'a',word:'resilient'}, now);
// new card previews: Again 1m, Hard ~6m (avg of 1,10 = 5.5→6), Good 10m, Easy 4 days
const p = S.preview(c, now);
console.log('new:', p);
assert.deepStrictEqual(p, ['۱ دقیقه','۶ دقیقه','۱۰ دقیقه','۴ روز']);
// Good -> step1 10m
let r = S.answer(c,3,now); c=r.card; assert.equal(c.type,'learning'); assert.equal(c.due-now,10*MIN);
console.log('step2:', S.preview(c, now));
assert.deepStrictEqual(S.preview(c,now), ['۱ دقیقه','۱۰ دقیقه','فردا','۴ روز']);
// Good -> graduate 1 day
r=S.answer(c,3,now); c=r.card; assert.equal(c.type,'review'); assert.equal(c.ivl,1); assert.equal(c.ease,2.5);
// next day review
now += DAY; 
let q = S.buildQueue([c], now, null, null); assert.equal(q.next && q.next.id, 'a');
console.log('review ivl1:', S.preview(c, now));
r=S.answer(c,3,now); c=r.card; console.log('good ivl ->', c.ivl);
assert.ok(c.ivl>=3 && c.ivl<=4);
// simulate several goods
for (let i=0;i<6;i++){ now = S.dayStart(c.dueDay, S.cfgOf()) + 3600000*6; const pv=S.preview(c,now); r=S.answer(c,3,now); c=r.card; console.log('good ->',c.ivl,'days', pv); }
// lapse
now = S.dayStart(c.dueDay, S.cfgOf()) + 3600000*6;
r=S.answer(c,1,now); c=r.card; assert.equal(c.type,'relearning'); assert.equal(c.lapses,1); assert.equal(c.ivl,1); assert.ok(Math.abs(c.ease-2.3)<1e-9);
console.log('relearn previews', S.preview(c, now));
r=S.answer(c,3,now); c=r.card; assert.equal(c.type,'review'); assert.equal(c.ivl,1);
// queue limits
const cards=[]; for(let i=0;i<50;i++) cards.push(S.newCard({id:'n'+i,word:'w'+i,order:i},now));
q=S.buildQueue(cards, now, null, null); assert.equal(q.counts.fresh,20);
q=S.buildQueue(cards, now, null, {day:S.dayNum(now,S.cfgOf()),newDone:15,revDone:0}); assert.equal(q.counts.fresh,5);
// ordering hard<good<easy for mature card
let m = Object.assign(S.newCard({id:'m'},now),{type:'review',ivl:30,ease:2.5,dueDay:S.dayNum(now,S.cfgOf()),reps:10});
const ivs=[2,3,4].map(e=>S.answer(m,e,now).card.ivl); console.log('mature hard/good/easy', ivs); assert.ok(ivs[0]<ivs[1]&&ivs[1]<ivs[2]);
// rollover: 3am belongs to previous day
const d1=S.dayNum(new Date(2026,10,30,3,0).getTime(),S.cfgOf()), d2=S.dayNum(new Date(2026,10,30,5,0).getTime(),S.cfgOf());
assert.equal(d2-d1,1);
console.log('OK');
