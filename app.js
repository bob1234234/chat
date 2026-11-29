(() => {
  'use strict';
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const STORE = 'chat-unified-v12-local-v1';
  const defaults = () => ({
    profileId: null,
    profiles: [],
    prefs: {voice:'', rate:1, pitch:1, volume:1, personality:'Natural', customPersonality:'', wake:'Yo, Chat', speakReplies:true, keepHistory:true, notifications:false, quietHours:false, privateCameras:true, localPhotos:true, memoryEnabled:true},
    devices: [
      {id:'lights-living',name:'Living room lights',type:'Lights',room:'Living room',connected:true,on:false,brightness:80},
      {id:'lights-bedroom',name:'Bedside lamp',type:'Lights',room:'Bedroom',connected:true,on:false,brightness:45},
      {id:'camera-front',name:'Front porch camera',type:'Camera',room:'Front porch',connected:true,on:false},
      {id:'macbook-share',name:'Shared MacBook',type:'Computer',room:'Office',connected:true,on:false}
    ],
    commands: [], routines: [{id:'routine-night',name:'Good night routine',time:'22:30',action:'turn off lights',lastFired:''}],
    memories: [], activity: [], support: [], timer: {endsAt:0,remaining:0,paused:false}
  });
  let data;
  try { data = Object.assign(defaults(), JSON.parse(localStorage.getItem(STORE) || '{}')); }
  catch { data = defaults(); }
  data.prefs = Object.assign(defaults().prefs, data.prefs || {});
  data.devices = Array.isArray(data.devices) ? data.devices : defaults().devices;
  data.profiles = Array.isArray(data.profiles) ? data.profiles : [];
  data.commands = Array.isArray(data.commands) ? data.commands : [];
  data.routines = Array.isArray(data.routines) ? data.routines : defaults().routines;
  data.memories = Array.isArray(data.memories) ? data.memories : [];
  data.activity = Array.isArray(data.activity) ? data.activity : [];
  data.support = Array.isArray(data.support) ? data.support : [];
  data.timer = Object.assign(defaults().timer, data.timer || {});
  const toastEl = $('#toast');
  let toastTimer, recognition = null, listeningTranscript = '', timerTick = null, routineTick = null, transferTick = null, supportTypingTimer = null;
  let panelOverlay = null, pendingPhotos = [], screenStream = null, speechWaveFrame = 0, speechWaveToken = 0;
  const currentProfile = () => data.profiles.find(p => p.id === data.profileId) || null;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function persist() {
    try { localStorage.setItem(STORE, JSON.stringify(data)); }
    catch { toast('Local storage is full. Remove an old photo or item to save more.'); }
  }
  function toast(text) {
    toastEl.textContent = text;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2400);
  }
  function logActivity(text) {
    data.activity.unshift({text, at:Date.now()});
    data.activity = data.activity.slice(0, 100);
    persist();
  }
  function stamp(time = Date.now()) {
    return new Date(time).toLocaleTimeString([], {hour:'numeric', minute:'2-digit'});
  }
  function setOrbState(state) {
    const orb = $('#orb');
    orb.classList.remove('listening','processing','speaking');
    if (state !== 'idle') orb.classList.add(state);
    orb.dataset.state = state;
    const labels = {idle:'Ready when you are', listening:'Listening', processing:'Processing', speaking:'Speaking'};
    orb.setAttribute('aria-label', `${labels[state]} - activate voice assistant`);
  }
  function setProfileUI() {
    const profile = currentProfile();
    $('#profileName').textContent = profile?.name || 'Guest';
    $('#profileState').textContent = profile ? (profile.email || profile.phone || 'Local demo profile') + ' · Local demo' : 'Not signed in';
    const avatar = $('#avatar');
    const oldImg = $('img', avatar);
    if (oldImg) oldImg.remove();
    const svg = $('svg', avatar);
    if (profile?.avatar) {
      if (svg) svg.style.display = 'none';
      const img = document.createElement('img');
      img.src = profile.avatar; img.alt = 'Profile picture';
      img.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:50%';
      avatar.append(img);
    } else if (svg) svg.style.display = '';
  }
  function setMainLight() {
    const main = data.devices.find(d => d.id === 'lights-living');
    const toggle = $('#lightsToggle');
    if (main && toggle) {
      toggle.classList.toggle('on', !!main.on);
      toggle.setAttribute('aria-pressed', String(!!main.on));
    }
  }
  function showScreen(name) {
    $$('.screen').forEach(s => s.classList.toggle('active', s.id === name + 'Screen'));
    $$('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
    $('#menuPanel').classList.remove('open');
    const active = $('.screen.active');
    if (active) active.scrollTop = 0;
    const dock = $('.dock'), indicator = $('#dockIndicator');
    if (dock && indicator) indicator.style.transform = `translateX(${['assistant','devices','profile'].indexOf(name) * 100}%)`;
  }
  $$('.tab').forEach(b => b.addEventListener('click', () => showScreen(b.dataset.tab)));
  $$('.menu-panel [data-goto],.list-row[data-goto]').forEach(b => b.addEventListener('click', () => showScreen(b.dataset.goto)));
  const dock = $('.dock');
  if (dock && !$('#dockIndicator')) {
    const indicator = document.createElement('span'); indicator.className = 'dock-indicator'; indicator.id = 'dockIndicator';
    dock.prepend(indicator);
  }
  showScreen('assistant');

  function ensureModalContent() {
    const box = $('.modal-box');
    if (!$('#modalContent')) {
      const content = document.createElement('div'); content.className = 'dialog-content'; content.id = 'modalContent';
      $('#modalBody').after(content);
    }
    return $('#modalContent');
  }
  function openDialog(title, body = '', contentHTML = '', actions = []) {
    $('#modalTitle').textContent = title;
    $('#modalBody').textContent = body;
    const content = ensureModalContent(); content.innerHTML = contentHTML;
    const done = $('#modalDone');
    done.hidden = actions.length > 0;
    done.onclick = () => closeDialog();
    let buttonBox = $('.modal-buttons', $('.modal-box'));
    if (buttonBox) buttonBox.remove();
    if (actions.length) {
      buttonBox = document.createElement('div'); buttonBox.className = 'modal-buttons';
      actions.forEach(action => {
        const button = document.createElement('button');
        button.className = action.primary ? 'primary-btn' : 'outline-btn';
        button.textContent = action.label;
        button.addEventListener('click', action.run);
        buttonBox.append(button);
      });
      done.after(buttonBox);
    }
    $('#modal').classList.remove('open','closing');
    void $('#modal').offsetWidth;
    $('#modal').classList.add('open');
    const first = $('input,select,textarea,button', content);
    if (first) setTimeout(() => first.focus({preventScroll:true}), 80);
  }
  function closeDialog() { const modal=$('#modal'); if(!modal.classList.contains('open'))return; modal.classList.add('closing'); setTimeout(()=>modal.classList.remove('open','closing'),240); }
  $('#modal').addEventListener('click', e => { if (e.target === $('#modal')) closeDialog(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeDialog(); closePanel(); $('#menuPanel').classList.remove('open'); closeSupport(); } });

  function createPanel(title, subtitle, bodyHTML) {
    closePanel();
    $('#app').classList.add('panel-open');
    panelOverlay = document.createElement('section'); panelOverlay.className = 'panel-overlay open'; panelOverlay.setAttribute('role','dialog'); panelOverlay.setAttribute('aria-modal','true');
    panelOverlay.innerHTML = `<header class="panel-head"><h2>${esc(title)}</h2><button class="panel-close" aria-label="Close">×</button></header><div class="panel-subtitle">${esc(subtitle)}</div><div class="panel-body">${bodyHTML}</div>`;
    $('#app').append(panelOverlay);
    $('.panel-close', panelOverlay).addEventListener('click', closePanel);
    return panelOverlay;
  }
  function closePanel() {
    if (panelOverlay) { const old = panelOverlay; panelOverlay = null; old.classList.remove('open'); setTimeout(() => old.remove(), 320); }
    $('#app').classList.remove('panel-open');
  }
  function openSupport() { const overlay=$('#supportOverlay'); overlay.classList.remove('closing'); $('#app').classList.add('support-open'); overlay.classList.add('open'); renderSupport(); }
  function closeSupport() { const overlay=$('#supportOverlay'); if(!overlay.classList.contains('open'))return; overlay.classList.add('closing'); $('#app').classList.remove('support-open'); setTimeout(()=>overlay.classList.remove('open','closing'),300); }
  function addSupportPrompt() {
    openDialog('Open support?', 'Would you like to be taken to the support chat?', '', [
      {label:'Maybe later', run:closeDialog},
      {label:'Open support', primary:true, run:() => { closeDialog(); openSupport(); }}
    ]);
  }
  $('#supportBtn').addEventListener('click', addSupportPrompt);
  $('#menuBtn').addEventListener('click', () => {
    $('#menuPanel').classList.toggle('open');
    if ($('#menuPanel').classList.contains('open')) logActivity('Opened navigation menu');
  });
  $('#menuHelp').addEventListener('click', () => { $('#menuPanel').classList.remove('open'); addSupportPrompt(); });
  $('#closeSupport').addEventListener('click', closeSupport);
  $('#backSupport').addEventListener('click', closeSupport);
  $('#downBtn').addEventListener('click', () => $('.screen.active')?.scrollBy({top:Math.round($('.screen.active').clientHeight*.7),behavior:'smooth'}));

  function addHistoryMessage(who, text, mine, images = []) {
    const at = Date.now();
    const item = {who, text, mine, images, at};
    if (data.prefs.keepHistory) { data.support.push(item); data.support = data.support.slice(-100); persist(); }
    appendSupportMessage(item);
  }
  function appendSupportMessage(item) {
    const messages = $('#messages');
    const wrap = document.createElement('div'); wrap.className = 'message' + (item.mine ? ' mine' : '');
    const by = document.createElement('div'); by.className = 'byline'; by.textContent = `${item.who} · ${stamp(item.at)}`; wrap.append(by);
    const bubble = document.createElement('div'); bubble.className = 'bubble';
    (item.images || []).forEach(src => { const img = document.createElement('img'); img.src = src; img.alt = 'Attached photo'; bubble.append(img); });
    if (item.text) bubble.append(document.createTextNode(item.text));
    wrap.append(bubble); messages.append(wrap); requestAnimationFrame(()=>{messages.scrollTop=messages.scrollHeight;});
  }
  function renderSupport() {
    const messages = $('#messages'); messages.replaceChildren();
    if (!data.prefs.keepHistory) data.support = [];
    if (!data.supportWelcomeShown) {
      data.supportWelcomeShown = true;
      const welcome = {who:'Chat Support - Demo',text:"Hi! Welcome to Chat Support. I'm the demo assistant. I can show how this chat works, but no live support service is connected. What can I help you with?",mine:false,images:[],at:Date.now()};
      if (data.prefs.keepHistory) data.support.push(welcome); else appendSupportMessage(welcome);
      persist();
    }
    data.support.forEach(appendSupportMessage);
    messages.scrollTop = messages.scrollHeight;
    const small = $('.support-agent small');
    small.textContent = 'AI support · Demo · No live service connected';
    $('#local-note').textContent = 'Demo chat · Messages and photos stay on this device';
    $('#typing').hidden = true;
  }
  // The original visible sample transcript is deliberately replaced with an empty conversation.
  $('#messages').replaceChildren();
  const typing = $('#typing');
  typing.innerHTML = '<span class="typing-bubble" aria-label="Support is typing"><i></i><i></i><i></i></span>';
  typing.hidden = true;
  $('.support-agent small').textContent = 'AI support · Demo · No live service connected';
  $('.local-note').id = 'local-note';
  $('#local-note').textContent = 'Demo chat · Messages and photos stay on this device';
  const transferActions = $('#transferActions');
  transferActions.innerHTML = '<button id="requestAgent" type="button">Request an agent</button>';
  $('#requestAgent').addEventListener('click', requestTransferConfirmation);
  function requestTransferConfirmation() {
    transferActions.replaceChildren();
    const ask = document.createElement('span'); ask.className = 'panel-subtitle'; ask.textContent = 'Request a transfer to a support agent?'; transferActions.append(ask);
    const yes = document.createElement('button'); yes.className = 'yes'; yes.textContent = 'Yes, transfer me';
    const no = document.createElement('button'); no.textContent = 'No, thanks';
    transferActions.append(yes,no);
    yes.addEventListener('click', startTransfer);
    no.addEventListener('click', () => { transferActions.replaceChildren(); const request=document.createElement('button');request.textContent='Request an agent';request.onclick=requestTransferConfirmation;transferActions.append(request);toast('Transfer not requested'); });
  }
  function startTransfer() {
    transferActions.replaceChildren();
    const status = $('.support-agent small');
    let remaining = 15;
    const cancel = document.createElement('button'); cancel.type='button'; cancel.textContent='Cancel transfer'; cancel.onclick=()=>{clearInterval(transferTick);transferTick=null;$('#typing').hidden=true;status.textContent='AI support · Demo · No live service connected';$('#local-note').textContent='Transfer simulation cancelled · No live support service is connected';addHistoryMessage('System','The simulated transfer was cancelled.',false);const retry=document.createElement('button');retry.type='button';retry.textContent='Request an agent';retry.onclick=requestTransferConfirmation;transferActions.replaceChildren(retry);};
    transferActions.append(cancel);
    const update = () => { status.textContent = `Connecting to support · 00:${String(remaining).padStart(2,'0')}`; };
    update(); $('#typing').hidden = false;
    clearInterval(transferTick);
    transferTick = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        clearInterval(transferTick); transferTick = null; $('#typing').hidden = true;
        status.textContent = 'AI support · Demo · No live service connected';
        $('#local-note').textContent = 'Transfer simulation ended · No live support service is connected';
        addHistoryMessage('System','The demo transfer ended. No live support agent is connected.',false);
        const retry = document.createElement('button'); retry.textContent = 'Request an agent'; retry.onclick=requestTransferConfirmation; transferActions.append(retry);
      } else update();
    }, 1000);
  }
  $('#supportForm').addEventListener('submit', e => {
    e.preventDefault();
    const input = $('#supportInput'), text = input.value.trim();
    if (!text && !pendingPhotos.length) return;
    const profile = currentProfile();
    const who = profile?.name || 'You';
    addHistoryMessage(who, text, true, pendingPhotos.map(p => p.data));
    input.value = ''; pendingPhotos = []; renderPreviews(); logActivity('Sent a local demo support message');
    $('#local-note').textContent = 'Demo chat - Message saved on this device; no live support is connected';
    if (!transferTick) { $('#typing').hidden=false; clearTimeout(supportTypingTimer); supportTypingTimer=setTimeout(()=>{ $('#typing').hidden=true; toast('Message saved locally. No live support service is connected.'); },650); }
  });
  const previewBox = document.createElement('div'); previewBox.className = 'attachment-preview'; previewBox.id = 'attachmentPreview'; $('#supportForm').before(previewBox);
  $('#photoBtn').addEventListener('click', () => {
    if (!data.prefs.localPhotos) { toast('Photo attachments are turned off in Privacy & permissions.'); return; }
    $('#photoInput').click();
  });
  $('#photoInput').addEventListener('change', async e => {
    const files = [...e.target.files]; e.target.value = '';
    for (const file of files) {
      if (!file.type.startsWith('image/')) continue;
      try { pendingPhotos.push({name:file.name,data:await imageToData(file)}); }
      catch { toast('Could not read that photo.'); }
    }
    renderPreviews();
  });
  function imageToData(file) {
    return new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onerror = reject;
      reader.onload = () => {
        const img = new Image(); img.onload = () => {
          const scale = Math.min(1, 1200 / Math.max(img.width,img.height));
          const canvas = document.createElement('canvas'); canvas.width = Math.max(1,Math.round(img.width*scale)); canvas.height = Math.max(1,Math.round(img.height*scale));
          const ctx = canvas.getContext('2d'); ctx.drawImage(img,0,0,canvas.width,canvas.height); resolve(canvas.toDataURL('image/jpeg',.76));
        }; img.onerror = reject; img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }
  function renderPreviews() {
    previewBox.replaceChildren();
    pendingPhotos.forEach((p,i) => {
      const item = document.createElement('div'); item.className = 'attachment-thumb';
      const img = document.createElement('img'); img.src = p.data; img.alt = p.name;
      const remove = document.createElement('button'); remove.type = 'button'; remove.textContent='×'; remove.setAttribute('aria-label','Remove attached photo');
      remove.onclick = () => { pendingPhotos.splice(i,1); renderPreviews(); };
      item.append(img,remove); previewBox.append(item);
    });
  }
  $('#moreSupport').addEventListener('click', () => openDialog('Support chat options', 'This is a local demo conversation.', '', [
    {label:'Close', run:closeDialog},
    {label:'Clear local chat', run:() => openDialog('Clear this chat?', 'This removes locally saved demo messages from this device.', '', [
      {label:'Cancel',run:closeDialog}, {label:'Clear chat',primary:true,run:() => {data.support=[];data.supportWelcomeShown=false;persist();renderSupport();closeDialog();toast('Local chat cleared');}}
    ])}
  ]));

  function renderActivityPanel(tab = 'activity') {
    const body = `<div class="panel-actions"><button data-history-tab="activity" class="${tab==='activity'?'primary':''}">Activity</button><button data-history-tab="messages" class="${tab==='messages'?'primary':''}">Conversation history</button></div><div id="historyBody"></div>`;
    const panel = createPanel('Recent activity', 'Saved locally on this device.', body);
    $$('[data-history-tab]',panel).forEach(b => b.onclick = () => { closePanel(); setTimeout(() => renderActivityPanel(b.dataset.historyTab), 280); });
    const host = $('#historyBody',panel);
    if (tab === 'messages') {
      if (!data.support.length) host.innerHTML = '<div class="empty-state">No saved support messages.</div>';
      else [...data.support].reverse().forEach(m => {const row=document.createElement('div');row.className='history-message';row.innerHTML=`<strong>${esc(m.who)} · ${esc(stamp(m.at))}</strong><div>${esc(m.text || 'Photo attachment')}</div>`;host.append(row);});
    } else {
      if (!data.activity.length) host.innerHTML = '<div class="empty-state">No activity yet.</div>';
      else data.activity.forEach(a => {const row=document.createElement('div');row.className='activity-item';row.textContent=a.text;const small=document.createElement('small');small.textContent=new Date(a.at).toLocaleString();row.append(small);host.append(row);});
    }
  }
  $('#menuBtn').addEventListener('contextmenu', e => {e.preventDefault();renderActivityPanel();});
  // The menu button opens the activity drawer on a normal tap, matching its history role.
  $('#menuBtn').addEventListener('click', () => { if ($('#menuPanel').classList.contains('open')) renderActivityPanel(); });

  function makeField(label, name, type='text', value='', extra='') {
    return `<label>${esc(label)}<input name="${esc(name)}" type="${esc(type)}" value="${esc(value)}" ${extra}></label>`;
  }
  function editProfile() {
    const profile = currentProfile() || {name:'Guest',email:'',phone:''};
    openDialog('Personal information', 'Saved only on this device.', `<form id="profileForm" class="form-grid">${makeField('Display name','name','text',profile.name)}${makeField('Email','email','email',profile.email)}${makeField('Phone number','phone','tel',profile.phone)}<button class="primary-btn" type="submit">Save changes</button></form>`);
    $('#profileForm').onsubmit = e => {
      e.preventDefault(); const fd=new FormData(e.currentTarget);
      if (!currentProfile()) { const guest={id:crypto.randomUUID(),name:'Guest',email:'',phone:'',avatar:''}; data.profiles.push(guest); data.profileId=guest.id; }
      const p=currentProfile(); p.name=String(fd.get('name')||'Guest').trim();p.email=String(fd.get('email')||'').trim();p.phone=String(fd.get('phone')||'').trim();
      persist();setProfileUI();closeDialog();logActivity('Updated local profile information');toast('Profile saved on this device');
    };
  }
  $('#editAvatar').addEventListener('click', () => $('#avatarInput').click());
  const avatarInput = document.createElement('input'); avatarInput.type='file'; avatarInput.accept='image/*'; avatarInput.hidden=true; avatarInput.id='avatarInput'; $('#app').append(avatarInput);
  avatarInput.addEventListener('change', async e => {
    const file=e.target.files?.[0];e.target.value='';if(!file)return;
    try { const dataURL=await imageToData(file); if(!currentProfile()){const guest={id:crypto.randomUUID(),name:'Guest',email:'',phone:'',avatar:''};data.profiles.push(guest);data.profileId=guest.id;} currentProfile().avatar=dataURL; persist();setProfileUI();logActivity('Changed local profile picture');toast('Profile picture saved locally'); }
    catch { toast('Could not load that photo.'); }
  });
  $('#createProfile').addEventListener('click', () => {
    openDialog('Create demo profile', 'This does not create a real Chat. account.', `<form id="newProfileForm" class="form-grid">${makeField('Name','name','text','')}<button class="primary-btn" type="submit">Create profile</button></form>`);
    $('#newProfileForm').onsubmit=e=>{e.preventDefault();const name=new FormData(e.currentTarget).get('name')?.toString().trim();if(!name)return;const p={id:crypto.randomUUID(),name,email:'',phone:'',avatar:''};data.profiles.push(p);data.profileId=p.id;persist();setProfileUI();closeDialog();logActivity('Created a local demo profile');toast('Demo profile created');};
  });

  function assistantPreferences() {
    const voices = window.speechSynthesis ? speechSynthesis.getVoices() : [];
    const voiceOptions = ['<option value="">System default</option>', ...voices.map(v=>`<option value="${esc(v.name)}" ${data.prefs.voice===v.name?'selected':''}>${esc(v.name)}${v.lang?' · '+esc(v.lang):''}</option>`)].join('');
    openDialog('Assistant preferences', 'Voice output and the orb are local previews. No AI service is connected.', `<label>Assistant personality<select name="personality"><option ${data.prefs.personality==='Calm'?'selected':''}>Calm</option><option ${data.prefs.personality==='Natural'?'selected':''}>Natural</option><option ${data.prefs.personality==='Energetic'?'selected':''}>Energetic</option></select></label><label>Voice<select name="voice">${voiceOptions}</select></label><label>Wake phrase<input name="wake" value="${esc(data.prefs.wake)}"></label><label>Speaking speed <input name="rate" type="range" min="0.65" max="1.45" step="0.05" value="${data.prefs.rate}"></label><label>Speaking pitch <input name="pitch" type="range" min="0.65" max="1.45" step="0.05" value="${data.prefs.pitch}"></label><label style="display:flex;align-items:center;gap:9px"><input name="speakReplies" type="checkbox" ${data.prefs.speakReplies?'checked':''}> Speak command confirmations</label><div class="panel-actions"><button type="button" id="voiceTest">Play voice preview</button><button type="submit" class="primary">Save preferences</button></div>`, []);
    const content=$('#modalContent');
    content.innerHTML=`<form id="prefsForm" class="form-grid">${content.innerHTML}</form>`;
    $('#prefsForm').addEventListener('submit',e=>{e.preventDefault();const fd=new FormData(e.currentTarget);data.prefs.personality=fd.get('personality');data.prefs.voice=fd.get('voice');data.prefs.wake=fd.get('wake')||'Yo, Chat';data.prefs.rate=Number(fd.get('rate')||1);data.prefs.pitch=Number(fd.get('pitch')||1);data.prefs.speakReplies=fd.has('speakReplies');persist();closeDialog();logActivity('Updated assistant preferences');toast('Preferences saved locally');});
    $('#voiceTest').addEventListener('click',()=>{
      const fd=new FormData($('#prefsForm'));
      const saved={voice:data.prefs.voice,rate:data.prefs.rate,pitch:data.prefs.pitch};
      data.prefs.voice=String(fd.get('voice')||'');data.prefs.rate=Number(fd.get('rate')||1);data.prefs.pitch=Number(fd.get('pitch')||1);
      speak(`${fd.get('wake')||'Yo, Chat'}. Voice preview.`,true);
      data.prefs.voice=saved.voice;data.prefs.rate=saved.rate;data.prefs.pitch=saved.pitch;
    });
  }
  function showAccountSetting(title) {
    if (title === 'Personal information' || title === 'Email & phone number') return editProfile();
    if (title === 'Assistant preferences') return assistantPreferences();
    if (title === 'Activity history') return renderActivityPanel();
    if (title === 'Custom commands & routines') return manageCommandsRoutines();
    if (title === 'Notifications') return notificationSettings();
    if (title === 'Privacy & permissions') return privacySettings();
    if (title === 'Memory management') return memorySettings();
    if (title === 'Connected devices') return showScreen('devices');
    if (title === 'Switch accounts') return switchAccounts();
    if (title === 'Household & family') return householdSettings();
    if (title === 'Password & security') return openDialog(title,'Sign-in and password services need a secure backend. This prototype does not collect or store passwords.');
    if (title === 'Sign out') return openDialog('Sign out of this demo?', 'Your local demo profile will remain saved on this device.', '', [{label:'Cancel',run:closeDialog},{label:'Sign out',primary:true,run:()=>{data.profileId=null;persist();setProfileUI();closeDialog();logActivity('Signed out of local demo profile');toast('Signed out');}}]);
    if (title === 'Delete account') return deleteAccount();
    openDialog(title, 'This setting is stored as a local demo preference. A real account service is not connected.');
  }
  $$('.list-row[data-modal]').forEach(row => row.addEventListener('click', () => showAccountSetting(row.dataset.modal)));
  const memoryRow=document.createElement('button');memoryRow.className='list-row';memoryRow.innerHTML='<svg viewBox="0 0 24 24"><path d="M12 3a7 7 0 0 0-4 12.7c.5.4 1 1.2 1 1.8h6c0-.6.5-1.4 1-1.8A7 7 0 0 0 12 3Zm-2 18h4m-4-3h4"/></svg>Memory management<span class="chevron">›</span>';memoryRow.addEventListener('click',()=>memorySettings());
  const assistantList=$$('.list-label').find(x=>x.textContent.trim()==='YOUR ASSISTANT')?.nextElementSibling;
  const activityRow=$$('.list-row').find(x=>x.textContent.includes('Activity history'));
  if(activityRow) activityRow.after(memoryRow);

  function switchAccounts() {
    const options = data.profiles.map(p=>`<option value="${esc(p.id)}" ${p.id===data.profileId?'selected':''}>${esc(p.name)}</option>`).join('');
    openDialog('Switch accounts','These are local demo profiles stored on this device.',`<label>Choose profile<select id="profileSelect"><option value="">Guest</option>${options}</select></label><div class="panel-actions"><button type="button" id="switchProfile" class="primary">Switch</button><button type="button" id="newProfileFromSwitch">Create demo profile</button></div>`);
    $('#switchProfile').onclick=()=>{data.profileId=$('#profileSelect').value||null;persist();setProfileUI();closeDialog();logActivity('Switched local profile');toast('Profile switched');};
    $('#newProfileFromSwitch').onclick=()=>{closeDialog();$('#createProfile').click();};
  }
  function householdSettings() {
    const list=data.profiles.map(p=>`<div class="device-manage-row"><div class="device-meta"><strong>${esc(p.name)}</strong><small>Local household profile</small></div></div>`).join('') || '<div class="empty-state">No demo family profiles.</div>';
    openDialog('Household & family','Demo profiles stay on this device.',`${list}<button type="button" id="addFamily" class="primary-btn">Add family profile</button>`);
    $('#addFamily').onclick=()=>{$('#modal').classList.remove('open');$('#createProfile').click();};
  }
  function deleteAccount() {
    const profile=currentProfile();
    openDialog('Delete local demo profile?', profile ? `This permanently removes ${profile.name}'s local profile and picture from this device. There is no real online account.` : 'There is no active demo profile to delete.', '', [
      {label:'Cancel',run:closeDialog}, {label:'Delete local profile',primary:true,run:()=>{if(profile){data.profiles=data.profiles.filter(p=>p.id!==profile.id);data.profileId=null;persist();setProfileUI();logActivity('Deleted local demo profile');toast('Local profile removed');}closeDialog();}}
    ]);
  }
  function memorySettings() {
    const list=data.memories.map((m,i)=>`<div class="device-manage-row"><div class="device-meta"><strong>${esc(m.text)}</strong><small>Saved locally</small></div><button data-delete-memory="${i}" class="mini-button danger">Remove</button></div>`).join('') || '<div class="empty-state">No saved memories.</div>';
    openDialog('Memory management','These notes are stored only on this device; no AI memory service is connected.',`<div class="device-manage">${list}</div><form id="memoryForm" class="form-grid"><label>Save a note<input name="memory" placeholder="Type a note to remember"></label><button class="primary-btn" type="submit">Save note</button></form>`);
    $$('[data-delete-memory]').forEach(b=>b.onclick=()=>{data.memories.splice(Number(b.dataset.deleteMemory),1);persist();memorySettings();});
    $('#memoryForm').onsubmit=e=>{e.preventDefault();const value=new FormData(e.currentTarget).get('memory')?.toString().trim();if(!value)return;data.memories.push({text:value,at:Date.now()});persist();memorySettings();toast('Note saved locally');};
  }
  function notificationSettings() {
    openDialog('Notifications','Preferences are local. Browser notifications require your permission.',`<label class="inline-row"><span>Timer notifications</span><input id="timerNotifications" class="setting-toggle" type="checkbox" ${data.prefs.notifications?'checked':''}></label><label class="inline-row"><span>Quiet hours</span><input id="quietHours" class="setting-toggle" type="checkbox" ${data.prefs.quietHours?'checked':''}></label><p class="panel-subtitle">Browser permission: ${'Notification' in window ? Notification.permission : 'not available'}</p><button class="primary-btn" id="enableNotifications">Enable browser notifications</button>`);
    $('#timerNotifications').onchange=e=>{data.prefs.notifications=e.target.checked;persist();};$('#quietHours').onchange=e=>{data.prefs.quietHours=e.target.checked;persist();};
    $('#enableNotifications').onclick=async()=>{if(!('Notification' in window)){toast('Notifications are unavailable in this browser');return;}const result=await Notification.requestPermission();toast(`Browser notifications: ${result}`);notificationSettings();};
  }
  function privacySettings() {
    openDialog('Privacy & permissions','This demo keeps settings, photos, and chat in this browser’s local storage. Nothing is sent to a service.',`<label class="inline-row"><span>Keep support history on this device</span><input id="keepHistory" class="setting-toggle" type="checkbox" ${data.prefs.keepHistory?'checked':''}></label><label class="inline-row"><span>Allow local photo previews</span><input id="localPhotos" class="setting-toggle" type="checkbox" ${data.prefs.localPhotos?'checked':''}></label><label class="inline-row"><span>Use camera sample previews</span><input id="privateCameras" class="setting-toggle" type="checkbox" ${data.prefs.privateCameras?'checked':''}></label><button class="outline-btn" id="clearActivity">Clear local activity history</button>`);
    $('#keepHistory').onchange=e=>{data.prefs.keepHistory=e.target.checked;if(!e.target.checked)data.support=[];persist();};$('#localPhotos').onchange=e=>{data.prefs.localPhotos=e.target.checked;persist();};$('#privateCameras').onchange=e=>{data.prefs.privateCameras=e.target.checked;persist();};
    $('#clearActivity').onclick=()=>openDialog('Clear activity history?','This removes the activity list saved on this device.', '',[{label:'Cancel',run:closeDialog},{label:'Clear history',primary:true,run:()=>{data.activity=[];persist();closeDialog();toast('Activity cleared');}}]);
  }
  function manageCommandsRoutines() {
    const commands=data.commands.map((c,i)=>`<div class="device-manage-row"><div class="device-meta"><strong>${esc(c.name)}</strong><small>“${esc(c.trigger)}” → ${esc(c.action)}</small></div><button data-command-remove="${i}" class="mini-button danger">Remove</button></div>`).join('')||'<div class="empty-state">No custom commands saved.</div>';
    const routines=data.routines.map((r,i)=>`<div class="device-manage-row"><div class="device-meta"><strong>${esc(r.name)}</strong><small>${esc(r.time)} · ${esc(r.action)} · app must stay open</small></div><button data-routine-remove="${i}" class="mini-button danger">Remove</button></div>`).join('')||'<div class="empty-state">No scheduled routines.</div>';
    openDialog('Custom commands & routines','Stored on this device. Scheduled routines run only while this demo is open.',`<strong>Custom commands</strong><div class="device-manage">${commands}</div><form id="commandSaveForm" class="form-grid">${makeField('Command name','name')}${makeField('Phrase to say','trigger')}${makeField('Action (example: turn on lights)','action')}<button class="primary-btn" type="submit">Add command</button></form><strong>Scheduled routines</strong><div class="device-manage">${routines}</div><form id="routineSaveForm" class="form-grid">${makeField('Routine name','name')}${makeField('Time','time','time','22:30')}${makeField('Action','action','text','turn off lights')}<button class="primary-btn" type="submit">Schedule routine</button></form>`);
    $$('[data-command-remove]').forEach(b=>b.onclick=()=>{data.commands.splice(Number(b.dataset.commandRemove),1);persist();manageCommandsRoutines();});
    $$('[data-routine-remove]').forEach(b=>b.onclick=()=>{data.routines.splice(Number(b.dataset.routineRemove),1);persist();manageCommandsRoutines();});
    $('#commandSaveForm').onsubmit=e=>{e.preventDefault();const fd=new FormData(e.currentTarget),name=fd.get('name')?.toString().trim(),trigger=fd.get('trigger')?.toString().trim(),action=fd.get('action')?.toString().trim();if(!name||!trigger||!action)return;data.commands.push({id:crypto.randomUUID(),name,trigger,action});persist();manageCommandsRoutines();toast('Custom command saved');};
    $('#routineSaveForm').onsubmit=e=>{e.preventDefault();const fd=new FormData(e.currentTarget),name=fd.get('name')?.toString().trim(),time=fd.get('time')?.toString(),action=fd.get('action')?.toString().trim();if(!name||!time||!action)return;data.routines.push({id:crypto.randomUUID(),name,time,action,lastFired:''});persist();manageCommandsRoutines();toast('Routine scheduled locally');};
  }

  function renderDeviceManager() {
    const grouped={};data.devices.forEach(d=>(grouped[d.room||'Other']??=[]).push(d));
    const body=Object.entries(grouped).map(([room,items])=>`<div class="list-label">${esc(room.toUpperCase())}</div>${items.map(d=>`<div class="device-manage-row" data-device-id="${esc(d.id)}"><span class="status-dot ${d.connected?'online':''}"></span><div class="device-meta"><strong>${esc(d.name)}</strong><small>${esc(d.type)} · ${d.connected?'Connected · Demo':'Disconnected'}</small></div><button data-device-action="rename" data-id="${esc(d.id)}">Rename</button><button data-device-action="connection" data-id="${esc(d.id)}">${d.connected?'Disconnect':'Connect'}</button><button data-device-action="remove" data-id="${esc(d.id)}" class="mini-button danger">×</button></div>`).join('')}`).join('');
    const panel=createPanel('Manage devices','Every listed device is simulated until a real integration is connected.',`<div class="device-manage">${body||'<div class="empty-state">No devices yet.</div>'}</div><div class="panel-actions"><button class="primary" id="panelAddDevice">＋ Add device</button></div>`);
    panel.querySelector('#panelAddDevice').onclick=()=>addDeviceDialog();
    $$('[data-device-action]',panel).forEach(b=>b.onclick=()=>deviceAction(b.dataset.id,b.dataset.deviceAction));
  }
  $('#addDevice').addEventListener('click', addDeviceDialog);
  const manageBtn=document.createElement('button');manageBtn.className='outline-btn';manageBtn.id='manageDevices';manageBtn.textContent='Manage devices';$('.devices-screen .fine').after(manageBtn);manageBtn.onclick=renderDeviceManager;
  function addDeviceDialog() {
    openDialog('Add a demo device','This adds a local simulated device. It will not connect to hardware.',`<form id="deviceForm" class="form-grid">${makeField('Device name','name')}<label>Type<select name="type"><option>Lights</option><option>Camera</option><option>Sensor</option><option>Computer</option><option>Thermostat</option></select></label>${makeField('Room','room','text','Living room')}<label class="inline-row"><span>Show as connected</span><input type="checkbox" name="connected" checked></label><button class="primary-btn" type="submit">Add device</button></form>`);
    $('#deviceForm').onsubmit=e=>{e.preventDefault();const fd=new FormData(e.currentTarget);const name=fd.get('name')?.toString().trim();if(!name)return;data.devices.push({id:crypto.randomUUID(),name,type:fd.get('type')?.toString()||'Device',room:fd.get('room')?.toString().trim()||'Other',connected:fd.has('connected'),on:false,brightness:75});persist();logActivity(`Added demo device: ${name}`);closeDialog();if(panelOverlay)renderDeviceManager();toast('Demo device added');};
  }
  function deviceAction(id, action) {
    const d=data.devices.find(x=>x.id===id);if(!d)return;
    if(action==='rename')openDialog('Rename device','Name is saved locally.',`<form id="renameDevice" class="form-grid">${makeField('Device name','name','text',d.name)}<button class="primary-btn" type="submit">Save name</button></form>`);
    else if(action==='connection'){d.connected=!d.connected;persist();renderDeviceManager();toast(`${d.name}: ${d.connected?'connected':'disconnected'} · demo`);return;}
    else if(action==='remove')openDialog('Remove this demo device?',`${d.name} will be removed from this device’s local demo list.`, '',[{label:'Cancel',run:closeDialog},{label:'Remove device',primary:true,run:()=>{data.devices=data.devices.filter(x=>x.id!==id);persist();closeDialog();renderDeviceManager();logActivity(`Removed demo device: ${d.name}`);}}]);
    const form=$('#renameDevice');if(form)form.onsubmit=e=>{e.preventDefault();d.name=new FormData(form).get('name')?.toString().trim()||d.name;persist();closeDialog();renderDeviceManager();toast('Device renamed');};
  }
  function showLights() {
    const lights=data.devices.filter(d=>d.type==='Lights');
    const html=lights.map(d=>`<div class="light-line"><span class="light-name"><strong>${esc(d.name)}</strong><small>${esc(d.room)} · ${d.connected?'Connected · Demo':'Disconnected'}</small></span><button class="tiny-toggle ${d.on?'on':''}" data-light-toggle="${esc(d.id)}" aria-label="Toggle ${esc(d.name)}"></button><div style="width:100%;flex-basis:100%;display:${d.on?'block':'none'}" class="brightness-wrap" data-brightness-wrap="${esc(d.id)}"><input type="range" min="1" max="100" value="${Number(d.brightness)||75}" data-brightness="${esc(d.id)}" aria-label="Brightness"><div class="range-value">${Number(d.brightness)||75}%</div></div></div>`).join('');
    const panel=createPanel('Lights','Local demo controls · No smart-home integration is connected.',`${html||'<div class="empty-state">No light devices. Add one from Devices.</div>'}`);
    $$('[data-light-toggle]',panel).forEach(b=>b.onclick=()=>{const d=data.devices.find(x=>x.id===b.dataset.lightToggle);d.on=!d.on;persist();showLights();logActivity(`${d.name} ${d.on?'turned on':'turned off'}`);});
    $$('[data-brightness]',panel).forEach(r=>r.oninput=()=>{const d=data.devices.find(x=>x.id===r.dataset.brightness);d.brightness=Number(r.value);$('.range-value',r.parentElement).textContent=`${d.brightness}%`;persist();});
  }
  $('#expandFeed').addEventListener('click',openCameraPanel);
  function openCameraPanel() {
    if (!data.prefs.privateCameras) { createPanel('Cameras','Camera previews are turned off in Privacy & permissions.','<div class="empty-state">Turn camera sample previews on in Privacy & permissions to view simulated feeds.</div>'); return; }
    const cams=data.devices.filter(d=>d.type==='Camera');
    const panel=createPanel('Cameras','Sample feeds only · No real camera connection is available.',`${cams.map(c=>`<div class="panel-card"><strong>${esc(c.name)}</strong><small>${esc(c.room)} · ${c.connected?'Connected · Demo':'Disconnected'}</small><div style="height:120px;background:linear-gradient(145deg,#292929,#111);border:1px solid #444;border-radius:13px;margin-top:12px;display:grid;place-items:center;color:#aaa;font-size:11px">SAMPLE FEED · NOT LIVE</div></div>`).join('')||'<div class="empty-state">No demo cameras added.</div>'}<div class="panel-actions"><button class="primary" id="manageCameras">Manage devices</button></div>`);
    panel.querySelector('#manageCameras').onclick=renderDeviceManager;
  }
  function videoTrackEnded(){screenStream?.getVideoTracks()[0]?.addEventListener('ended',()=>{screenStream=null;$('#screenShareState').textContent='Screen sharing inactive';$('#shareBtn').textContent='Request screen sharing';});}
  async function startShare(){
    if(!navigator.mediaDevices?.getDisplayMedia){toast('Screen sharing is unavailable in this browser.');return;}
    try{screenStream=await navigator.mediaDevices.getDisplayMedia({video:true,audio:false});$('#screenShareState').textContent='Screen preview active on this device';const video=document.createElement('video');video.autoplay=true;video.muted=true;video.playsInline=true;video.srcObject=screenStream;video.style.cssText='display:block;width:100%;max-height:160px;object-fit:contain;border-radius:12px;margin-top:10px;background:#000';$('.device-card:not(.row)').append(video);$('#shareBtn').textContent='Stop screen preview';$('#shareBtn').onclick=()=>{screenStream?.getTracks().forEach(t=>t.stop());screenStream=null;video.remove();$('#screenShareState').textContent='Screen sharing inactive';$('#shareBtn').textContent='Request screen sharing';$('#shareBtn').onclick=startShare;};videoTrackEnded();}catch{toast('Screen share was cancelled or unavailable.');}
  }
  // Reset the direct listener to a reusable, real browser screen-picker action.
  $('#shareBtn').onclick=startShare;

  function showTimerPanel() {
    const panel=createPanel('Timer','Runs on this device while the app is open.',`<div class="panel-card"><div class="timer-display" id="timerDisplay">00:00</div><div class="timer-config"><label class="form-grid">Minutes<input class="field" id="timerMinutes" type="number" min="0" max="999" value="${Math.floor((data.timer.remaining||0)/60000)}"></label><label class="form-grid">Seconds<input class="field" id="timerSeconds" type="number" min="0" max="59" value="${Math.floor(((data.timer.remaining||0)%60000)/1000)}"></label></div><div class="panel-actions"><button class="primary" id="timerStart">Start</button><button id="timerPause">Pause</button><button id="timerReset">Reset</button></div></div><div class="panel-subtitle">Timer state is saved locally. Background alerts depend on browser support and notification permission.</div>`);
    renderTimerText();panel.querySelector('#timerStart').onclick=()=>startTimerFromFields();panel.querySelector('#timerPause').onclick=pauseTimer;panel.querySelector('#timerReset').onclick=resetTimer;
  }
  function renderTimerText(){const el=$('#timerDisplay');if(!el)return;const ms=data.timer.endsAt?Math.max(0,data.timer.endsAt-Date.now()):Math.max(0,data.timer.remaining);const s=Math.ceil(ms/1000);el.textContent=`${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;}
  function startTimer(ms){if(ms<=0){toast('Choose a timer duration first');return;}data.timer={endsAt:Date.now()+ms,remaining:ms,paused:false};persist();renderTimerText();logActivity('Started a timer');if(!timerTick)timerTick=setInterval(()=>{if(!data.timer.endsAt)return;const remain=data.timer.endsAt-Date.now();data.timer.remaining=Math.max(0,remain);renderTimerText();persist();if(remain<=0){clearInterval(timerTick);timerTick=null;data.timer={endsAt:0,remaining:0,paused:false};persist();toast('Timer finished');if(data.prefs.notifications&&!data.prefs.quietHours&&'Notification'in window&&Notification.permission==='granted')new Notification('Chat. timer', {body:'Your timer finished.'});if(data.prefs.speakReplies)speak('Your timer is finished.',false);}},250);}
  function startTimerFromFields(){const minutes=Math.max(0,Number($('#timerMinutes')?.value||0)),seconds=Math.max(0,Math.min(59,Number($('#timerSeconds')?.value||0)));startTimer((minutes*60+seconds)*1000);}
  function pauseTimer(){if(data.timer.endsAt){data.timer.remaining=Math.max(0,data.timer.endsAt-Date.now());data.timer.endsAt=0;data.timer.paused=true;persist();renderTimerText();toast('Timer paused');}else if(data.timer.paused&&data.timer.remaining){startTimer(data.timer.remaining);toast('Timer resumed');}}
  function resetTimer(){data.timer={endsAt:0,remaining:0,paused:false};persist();renderTimerText();toast('Timer reset');}
  if(data.timer.endsAt>0){if(data.timer.endsAt<=Date.now()){data.timer={endsAt:0,remaining:0,paused:false};persist();}else startTimer(data.timer.endsAt-Date.now());}

  function routineAction(action) {
    const text=action.toLowerCase();
    if(text.includes('light')) {const on=/(turn on|switch on|lights on)/.test(text);data.devices.filter(d=>d.type==='Lights').forEach(d=>d.on=on);persist();toast(`Demo lights ${on?'on':'off'}`);}
    else if(text.includes('timer')) {startTimer(5*60*1000);toast('Five-minute demo timer started');}
    else toast(`Routine action saved: ${action}`);
  }
  function checkRoutines(){const now=new Date(),time=`${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`,day=now.toISOString().slice(0,10);data.routines.forEach(r=>{if(r.time===time&&r.lastFired!==day){r.lastFired=day;persist();logActivity(`Routine ran: ${r.name}`);routineAction(r.action);}});}
  routineTick=setInterval(checkRoutines,15000);checkRoutines();

  function speak(text,preview=false) {
    if(!('speechSynthesis'in window)){toast('Speech output is not supported in this browser.');return;}
    if(speechWaveFrame)cancelAnimationFrame(speechWaveFrame);speechWaveFrame=0;const token=++speechWaveToken;const orb=$('#orb'),bars=$$('#orb .wave i');orb.removeAttribute('data-speech-meter');bars.forEach(bar=>bar.style.transform='');speechSynthesis.cancel();const utterance=new SpeechSynthesisUtterance(text);utterance.rate=Number(data.prefs.rate)||1;utterance.pitch=Number(data.prefs.pitch)||1;utterance.volume=Number(data.prefs.volume??1);
    const voices=speechSynthesis.getVoices();const voice=voices.find(v=>v.name===data.prefs.voice);if(voice)utterance.voice=voice;
    let energy=.18,target=.72,lastWordAt=0;
    const animateWave=now=>{if(token!==speechWaveToken)return;if(lastWordAt&&now-lastWordAt>520)target=.18;energy+=(target-energy)*.18;bars.forEach((bar,i)=>{const pulse=.5+.5*Math.sin(now/72+i*.92);const phrase=.5+.5*Math.sin(now/165+i*.61);const scale=.22+energy*(.48+pulse*.35)+phrase*.12;bar.style.transform=`scaleY(${Math.max(.2,Math.min(1.55,scale))})`;});speechWaveFrame=requestAnimationFrame(animateWave);};
    const finishSpeech=()=>{if(token!==speechWaveToken)return;if(speechWaveFrame)cancelAnimationFrame(speechWaveFrame);speechWaveFrame=0;orb.removeAttribute('data-speech-meter');bars.forEach(bar=>bar.style.transform='');setOrbState('idle');};
    utterance.onstart=()=>{setOrbState('speaking');orb.dataset.speechMeter='true';speechWaveFrame=requestAnimationFrame(animateWave);};
    utterance.onboundary=e=>{lastWordAt=performance.now();const start=Number(e.charIndex)||0,word=utterance.text.slice(start,start+Math.max(1,Number(e.charLength)||8)).split(/\s/)[0].toLowerCase();const syllables=Math.max(1,(word.match(/[aeiouy]+/g)||[]).length);target=Math.min(1.12,.36+syllables*.12+Math.min(word.length,10)*.018);};
    utterance.onend=finishSpeech;utterance.onerror=finishSpeech;
    speechSynthesis.speak(utterance);if(preview)logActivity('Played voice preview');
  }
  const voiceCaption=$('.voice-caption');voiceCaption.id='voicePreview';voiceCaption.setAttribute('role','button');voiceCaption.tabIndex=0;voiceCaption.setAttribute('aria-label','Play Yo, Chat voice preview');
  voiceCaption.addEventListener('click',()=>speak(`${data.prefs.wake}. Voice preview.`,true));voiceCaption.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();speak(`${data.prefs.wake}. Voice preview.`,true);}});
  let wakePhraseMode = false;
  let wakePhraseHeard = false;
  function beginListening() {
    const API=window.SpeechRecognition||window.webkitSpeechRecognition;
    if(!API){toast('Voice recognition is unavailable here. Type a command instead.');return;}
    if(recognition){wakePhraseMode=false;wakePhraseHeard=false;recognition.stop();recognition=null;setOrbState('idle');toast('Wake phrase listening stopped');return;}
    wakePhraseMode=true;wakePhraseHeard=false;
    recognition=new API();recognition.lang=navigator.language||'en-US';recognition.interimResults=true;recognition.continuous=true;
    recognition.onstart=()=>{listeningTranscript='';setOrbState('listening');toast(`Listening for ${data.prefs.wake || 'Yo, Chat'}`);window.ChatFeatures?.startMeter?.();};recognition.onresult=e=>{for(let i=e.resultIndex;i<e.results.length;i++){if(!e.results[i].isFinal)continue;const heard=e.results[i][0].transcript.trim();const wake=(data.prefs.wake||'Yo, Chat').trim();if(!wakePhraseHeard&&heard.toLowerCase().includes(wake.toLowerCase())){wakePhraseHeard=true;toast('I’m listening');continue;}if(wakePhraseHeard){wakePhraseHeard=false;recognition?.stop();recognition=null;wakePhraseMode=false;setOrbState('processing');if(window.ChatFeatures?.handleText)window.ChatFeatures.handleText(heard);else handleCommand(heard);return;}}};
    recognition.onerror=e=>{recognition=null;setOrbState('idle');toast(e.error==='not-allowed'?'Microphone access was denied. You can type instead.':'Voice input ended. Try typing your command.');};
    recognition.onend=()=>{if(recognition&&wakePhraseMode){try{recognition.start();return;}catch{}}recognition=null;setOrbState('idle');};
    try{recognition.start();}catch{recognition=null;setOrbState('idle');toast('Voice input could not start.');}
  }
  $('#orb').addEventListener('click',beginListening);$('#orb').addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();beginListening();}});
  function handleCommand(raw) {
    const q=raw.trim();if(!q)return;setOrbState('processing');logActivity(`Command: ${q}`);$('#commandInput').value='';
    const normalized=q.toLowerCase();
    const custom=data.commands.find(c=>normalized.includes(c.trigger.toLowerCase()));
    if(custom){runCommandAction(custom.action,custom.name);return;}
    if(/camera|cameras|front porch/.test(normalized)){showScreen('devices');openCameraPanel();return;}
    if(/light/.test(normalized)){const turnOn=!/(turn off|switch off|lights off|shut off)/.test(normalized);data.devices.filter(d=>d.type==='Lights').forEach(d=>d.on=turnOn);persist();setMainLight();toast(`Demo lights ${turnOn?'turned on':'turned off'}`);if(data.prefs.speakReplies)speak(`Demo lights ${turnOn?'turned on':'turned off'}.`);else setOrbState('idle');return;}
    const timerMatch=normalized.match(/(?:timer|countdown)(?:\s+for)?\s+(\d+)\s*(second|seconds|minute|minutes|min|hour|hours)?/);
    if(timerMatch){const n=Number(timerMatch[1]),unit=timerMatch[2]||'minutes',factor=unit.startsWith('hour')?3600000:unit.startsWith('second')?1000:60000;startTimer(n*factor);closePanel();showTimerPanel();if(data.prefs.speakReplies)speak(`Timer started for ${n} ${unit}.`);else setOrbState('idle');return;}
    if(/timer/.test(normalized)){showTimerPanel();setOrbState('idle');return;}
    if(/profile|settings/.test(normalized)){showScreen('profile');setOrbState('idle');return;}
    if(/device/.test(normalized)){showScreen('devices');setOrbState('idle');return;}
    if(/support|help/.test(normalized)){setOrbState('idle');addSupportPrompt();return;}
    toast('No AI service is connected. You can still control demo lights, cameras, and timers.');
    if(data.prefs.speakReplies)speak('No AI service is connected.');else setOrbState('idle');
  }
  function runCommandAction(action, label='Custom command') {const text=String(action).toLowerCase();if(text.includes('light')){const on=!/(off|turn off|switch off)/.test(text);data.devices.filter(d=>d.type==='Lights').forEach(d=>d.on=on);persist();setMainLight();toast(`${label}: demo lights ${on?'on':'off'}`);}else if(text.includes('timer')){startTimer(5*60*1000);toast(`${label}: five-minute timer started`);}else if(text.includes('camera')){showScreen('devices');openCameraPanel();}else toast(`${label} · action saved: ${action}`);if(data.prefs.speakReplies)speak(`${label} complete.`);else setOrbState('idle');}
  $('#commandForm').addEventListener('submit',e=>{e.preventDefault();handleCommand($('#commandInput').value);});

  function showTimerFromShortcut(){showTimerPanel();}
  // Camera/light/timer quick actions keep their pictured placement and only add working panels.
  function installLightsAndTimerActions(){
    const quick=$$('.quick [data-quick]');
    quick.forEach(b=>{b.onclick=()=>{const action=b.dataset.quick;if(action==='Lights')showLights();else if(action==='Cameras'){showScreen('devices');openCameraPanel();}else showTimerFromShortcut();};});
  }
  installLightsAndTimerActions();
  $('#lightsToggle').addEventListener('click',()=>{const light=data.devices.find(d=>d.id==='lights-living');if(light){light.on=!light.on;persist();setMainLight();logActivity(`Living room lights ${light.on?'on':'off'}`);toast(`Living room lights ${light.on?'on':'off'} · demo`);}});

  // Activity opens from the top-left icon; a short press preserves the familiar menu affordance.
  $('#menuBtn').addEventListener('click',e=>{e.stopImmediatePropagation();$('#menuPanel').classList.remove('open');renderActivityPanel();},{capture:true});
  const originalMenuHelp=$('#menuHelp');originalMenuHelp.onclick=()=>addSupportPrompt();

  $$('.list-row[data-modal]').forEach(row=>row.addEventListener('click',()=>showAccountSetting(row.dataset.modal)));
  $('#helpRow').addEventListener('click',addSupportPrompt);
  setProfileUI();setMainLight();

  // Press feedback, pointer-safe dialog focus, and local-only activity marker.
  $$('.round-icon,.qicon,.outline-btn,.primary-btn,.list-row,.panel-close,.send,.compose-send').forEach(button=>button.addEventListener('pointerdown',()=>button.classList.add('pressed')));
  document.addEventListener('pointerup',()=>$$('.pressed').forEach(el=>el.classList.remove('pressed')));
  if('serviceWorker'in navigator&&location.protocol.startsWith('http'))navigator.serviceWorker.register('./sw.js').catch(()=>{});
  logActivity('Opened Chat. demo');
  window.ChatApp={data,persist,logActivity,addSupportPrompt,openDialog,closeDialog,createPanel,closePanel,showScreen,setOrbState,speak,toast,currentProfile,handleCommand,stopLegacyTimer:()=>{if(timerTick){clearInterval(timerTick);timerTick=null;}},stopRoutineTicker:()=>{if(routineTick){clearInterval(routineTick);routineTick=null;}}};
})();
