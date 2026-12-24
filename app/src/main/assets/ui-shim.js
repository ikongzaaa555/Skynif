/* ui-shim.js — ผูก view.js เดิมเข้ากับ DOM ใหม่ โดยไม่แก้ view.js */
(function(){
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];

  /* ---------- 1. ย้าย dynamic panels จาก view.js เข้า sheet ---------- */
  const dynamicBody = $('#dynamic-body');
  const dynamicHost = $('#dynamic-host');
  const sheetTitle  = $('#sheetTitle');

  function collectDynamicPanels(){
    // view.js สร้าง .panel ต่อจาก #viewer และ poserHud เป็น .panel
    // รวมถึง panel ที่มี class panel ทุกตัวที่อยู่นอก #parts-panel
    $$('.panel').forEach(p=>{
      if(p.closest('#parts-panel') || p.closest('#dynamic-body')) return;
      dynamicBody.appendChild(p);
    });
    // ย้ายปุ่มทั้งหมดจาก .toolbar เดิมเข้า sheet
    const tb = $('.toolbar');
    if(tb){
      const grp = document.createElement('div');
      grp.className = 'panel';
      grp.innerHTML = '<h3>TOOLS</h3>';
      [...tb.children].forEach(c=>grp.appendChild(c));
      dynamicBody.appendChild(grp);
    }
  }

  function openSheet(title){
    sheetTitle.textContent = title || 'TOOLS';
    dynamicHost.classList.add('open');
    collectDynamicPanels();
  }
  function closeSheet(){ dynamicHost.classList.remove('open'); }

  $('#sheetClose').addEventListener('click', closeSheet);
  $('#dynamic-backdrop').addEventListener('click', closeSheet);
  $('#menuBtn').addEventListener('click', ()=>openSheet('TOOLS'));

  /* ---------- 2. ปุ่ม viewer ---------- */
  $('#vFsBtn').addEventListener('click', ()=>{
    const btn = $$('.toolbar button').find(b=>/เต็มจอ/.test(b.textContent));
    if(btn) btn.click();
  });
  $('#vFitBtn').addEventListener('click', ()=>{
    const btn = $$('.toolbar button').find(b=>/จัดกลาง/.test(b.textContent));
    if(btn) btn.click();
  });
  $('#vBoxBtn').addEventListener('click', ()=>{
    const btn = $$('.toolbar button').find(b=>/แกนกลาง/.test(b.textContent));
    if(btn) btn.click();
  });

  /* ---------- 3. tool strip ↔ moveBtn ของ view.js ---------- */
  function syncTool(modeName){
    const map = {select:0, move:1, rotate:2, scale:3};
    $$('#toolstrip .tool-btn').forEach(b=>{
      const m = b.dataset.tool;
      const idx = map[m];
      b.classList.toggle('active', idx === window.__skynifMode);
    });
  }
  // ดักจับการเปลี่ยน mode โดยดูจากข้อความปุ่ม moveBtn
  const moveBtn = $$('.toolbar button').find(b=>/โหมด:/.test(b.textContent));
  if(moveBtn){
    const obs = new MutationObserver(()=>{
      const t = moveBtn.textContent;
      let idx = 0;
      if(/ย้ายชิ้น/.test(t)) idx = 1;
      else if(/ย้ายทั้งตัว/.test(t)) idx = 2;
      else if(/จัดท่า/.test(t)) idx = 3;
      window.__skynifMode = idx;
      syncTool();
    });
    obs.observe(moveBtn,{childList:true,characterData:true,subtree:true});
  }
  $$('#toolstrip .tool-btn').forEach(b=>{
    b.addEventListener('click', ()=>{
      if(!moveBtn) return;
      const target = {select:0,move:1,rotate:2,scale:3}[b.dataset.tool];
      // กด moveBtn วนไปจนถึงโหมดที่ต้องการ
      let guard = 0;
      while(guard++ < 6){
        const t = moveBtn.textContent;
        let cur = 0;
        if(/ย้ายชิ้น/.test(t)) cur = 1;
        else if(/ย้ายทั้งตัว/.test(t)) cur = 2;
        else if(/จัดท่า/.test(t)) cur = 3;
        if(cur === target) break;
        moveBtn.click();
      }
    });
  });

  /* ---------- 4. bottom nav ---------- */
  $$('#bottom-nav .nav-btn').forEach(b=>{
    b.addEventListener('click', ()=>{
      $$('#bottom-nav .nav-btn').forEach(x=>x.classList.remove('active'));
      b.classList.add('active');
      const tab = b.dataset.nav;
      if(tab === 'viewer'){
        $('#viewer-wrap').style.display = '';
        $('#parts-panel').style.display = '';
        closeSheet();
      } else if(tab === 'parts'){
        $('#parts-panel').scrollIntoView({behavior:'smooth'});
        openSheet('SCENE PARTS');
      } else {
        openSheet('INFO');
      }
    });
  });

  /* ---------- 5. อัปเดต badge / empty state / top status ---------- */
  const infoEl = $('#info');
  const countEl = $('#partsCount');
  const emptyEl = $('#partsEmpty');
  const statusEl = $('#topStatus');
  const emptyHint = $('#emptyHint');

  function syncCount(){
    const n = $$('#list .part').length;
    countEl.textContent = n;
    emptyEl.style.display = n ? 'none' : '';
    emptyHint.style.display = n ? 'none' : '';
    statusEl.textContent = n ? `${n} part${n>1?'s':''} loaded` : 'No model loaded';
    if(infoEl) statusEl.title = infoEl.textContent;
  }
  const listEl = $('#list');
  if(listEl){
    new MutationObserver(syncCount).observe(listEl,{childList:true,subtree:true});
  }

  /* ---------- 6. ปุ่ม search/filter (mock) ---------- */
  $('#partsSearchBtn').addEventListener('click', ()=>{
    const q = prompt('ค้นหาชื่อ part:');
    if(!q) return;
    $$('#list .part').forEach(p=>{
      p.style.display = p.textContent.toLowerCase().includes(q.toLowerCase()) ? '' : 'none';
    });
  });
  $('#partsFilterBtn').addEventListener('click', ()=>{
    $$('#list .part').forEach(p=>p.style.display = '');
  });

  /* ---------- 7. เริ่มต้น ---------- */
  window.addEventListener('load', ()=>{
    // ย้าย panel ที่ view.js สร้างหลัง load
    setTimeout(()=>{
      collectDynamicPanels();
      syncCount();
    }, 300);
  });
})();
