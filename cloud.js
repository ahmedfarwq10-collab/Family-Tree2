(() => {
const db = (window.SUPABASE_URL && window.SUPABASE_ANON_KEY && window.supabase)
  ? supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;
const T = ['persons','wives','requests','logs','meta'];
let snap = {}, ready = false, queue = Promise.resolve();
const rows = t => t === 'meta' ? [{id:'site', rootId:state.rootId, siteIntro:state.siteIntro || ''}] : (state[t] || []);
const take = () => T.forEach(t => snap[t] = new Map(rows(t).map(r => [r.id, JSON.stringify(r)])));
const check = r => { if (r.error) throw r.error; return r.data; };
async function all(t) {
  let out = [];
  for (let i = 0;; i += 1000) {
    const d = check(await db.from(t).select('data').order('id').range(i, i + 999));
    out = out.concat(d.map(x => x.data));
    if (d.length < 1000) return out;
  }
}
async function load() {
  state = JSON.parse(JSON.stringify(REAL_PDF_TREE_DATA));
  state.users = []; state.requests = []; state.logs = []; currentUser = null; ready = false;
  if (!db) return;
  const session = check(await db.auth.getSession()).session;
  let me = null;
  if (session) {
    const admins = check(await db.from('admins').select('*'));
    me = admins.find(a => a.email === session.user.email.toLowerCase() && a.active);
    if (me) {
      currentUser = {id:me.email, username:me.email, displayName:me.name, role:me.role,
        perms:{add:me.can_add, edit:me.can_edit, delete:me.can_delete}};
      state.users = admins.map(a => ({id:a.email, username:a.email, displayName:a.name, role:a.role,
        active:a.active, perms:{add:a.can_add, edit:a.can_edit, delete:a.can_delete}}));
      state.requests = (await all('requests')).sort((a,b) => (b.ts||'').localeCompare(a.ts||''));
      state.logs = (await all('logs')).sort((a,b) => (b.ts||'').localeCompare(a.ts||'')).slice(0,150);
    }
  }
  const persons = await all('persons');
  if (persons.length) {
    state.persons = persons; state.wives = await all('wives');
    const m = (await all('meta'))[0];
    if (m) { state.rootId = m.rootId; state.siteIntro = m.siteIntro; }
    take();
  } else {
    take();
    if (me && me.role === 'owner') { snap.persons.clear(); snap.wives.clear(); snap.meta.clear(); }
  }
  ready = true;
  if (!persons.length && me && me.role === 'owner') await push();
}
async function push() {
  for (const t of T) {
    if (!currentUser && t !== 'requests') continue;
    const now = new Map(rows(t).map(r => [r.id, JSON.stringify(r)])), old = snap[t];
    const added = [...now].filter(([id]) => !old.has(id));
    if (added.length) check(await db.from(t).insert(added.map(([id,j]) => ({id, data:JSON.parse(j)}))));
    added.forEach(([id,j]) => old.set(id,j));
    if (!currentUser || t === 'logs') continue;
    for (const [id,j] of now) if (old.get(id) !== j) {
      const d = check(await db.from(t).update({data:JSON.parse(j)}).eq('id',id).select('id'));
      if (!d.length) throw new Error('لا توجد صلاحية للتعديل');
      old.set(id,j);
    }
    const gone = [...old.keys()].filter(id => !now.has(id));
    if (!gone.length || t === 'meta') continue;
    if (gone.length > 30 && !confirm(`سيتم حذف ${gone.length} سجلاً من قاعدة البيانات للجميع. متابعة؟`)) throw new Error('أُلغي الحذف');
    for (let i = 0; i < gone.length; i += 100) {
      const part = gone.slice(i, i + 100);
      const d = check(await db.from(t).delete().in('id', part).select('id'));
      if (d.length < part.length) throw new Error('لا توجد صلاحية للحذف');
      part.forEach(id => old.delete(id));
    }
  }
}
async function refresh() {
  try { await load(); } catch (e) { console.error(e); showToast('تعذّر الاتصال بقاعدة البيانات', 'error'); }
}
window.saveState = () => {
  if (!ready) { showToast('لم يُحفظ: قاعدة البيانات غير متصلة', 'error'); return; }
  queue = queue.then(push).catch(async e => {
    console.error(e); showToast('لم يتم الحفظ: ' + e.message, 'error');
    if (currentUser) { await refresh(); renderAll(); }
  });
};
window.loadState = () => { state = JSON.parse(JSON.stringify(REAL_PDF_TREE_DATA)); };
window.ensureOwnerAccount = refresh;
window.handleLoginSubmit = async e => {
  e.preventDefault();
  const box = document.getElementById('loginError');
  const fail = m => { box.textContent = m; box.classList.remove('hidden'); };
  if (!db) return fail('قاعدة البيانات غير مربوطة بعد.');
  const {error} = await db.auth.signInWithPassword({email:document.getElementById('loginUsername').value.trim(),
    password:document.getElementById('loginPassword').value});
  if (error) return fail('البريد أو كلمة المرور غير صحيحة.');
  await refresh();
  if (!currentUser) { await db.auth.signOut(); return fail('هذا الحساب ليس مديراً مفعّلاً.'); }
  closeModal('loginModal'); renderAll(); showToast('أهلاً بك، ' + currentUser.displayName);
};
window.logout = async () => {
  await queue; await db.auth.signOut(); await refresh();
  closeModal('adminDashboardModal'); renderAll();
};
async function admin(run) {
  try { check(await run()); await refresh(); renderAdminTabBody(); }
  catch (e) { showToast('تعذّر تنفيذ العملية: ' + e.message, 'error'); }
}
window.handleCreateAdminUser = e => {
  e.preventDefault();
  const v = id => document.getElementById(id);
  admin(() => db.from('admins').insert({email:v('nuUsername').value.trim().toLowerCase(), name:v('nuDisplay').value.trim(),
    can_add:v('nuAdd').checked, can_edit:v('nuEdit').checked, can_delete:v('nuDel').checked}));
};
window.toggleAdminActive = id => admin(() => db.from('admins').update({active:!state.users.find(u => u.id === id).active}).eq('email',id));
window.deleteAdminUser = id => { if (confirm('حذف هذا المدير؟')) admin(() => db.from('admins').delete().eq('email',id)); };
// الحقول: بريد بدل اسم المستخدم، ولا كلمة مرور عند إضافة مدير
new MutationObserver(() => {
  const p = document.getElementById('nuPassword'); if (p) p.remove();
  const u = document.getElementById('nuUsername'); if (u && u.type !== 'email') { u.type = 'email'; u.placeholder = 'بريد المدير'; }
}).observe(document.documentElement, {childList:true, subtree:true});
})();
