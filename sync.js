/* Synchronizacja scenariuszy z bazą biura (Supabase, to samo konto co Zadania RM).
   Najpierw zapis na urządzeniu (działa bez zasięgu), w tle wysyłka i pobranie. Wygrywa nowsza zmiana.
   sc.sync = sc.zm z ostatniej wysyłki; różne = czeka na wysłanie. Usunięte czekają w tp_del.
   Korzysta z SC, zapiszSC, rysujListe itd. z index.html. */
const Sync = (function(){
  const cfg = window.RM_CONFIG || {};
  let sb = null, user = null, trwa = false, ponow = false, blad = "", kanal = null, t = null, ostatnia = null;
  const czytajDel = () => { try { return JSON.parse(localStorage.getItem("tp_del")||"{}"); } catch(e){ return {}; } };
  const zapiszDel = d => { try { localStorage.setItem("tp_del", JSON.stringify(d)); } catch(e){} };
  const pelny = sc => (sc.tekst||"").trim() || (sc.tytul||"").trim();
  const doWyslania = () => SC.filter(sc => sc.sync !== sc.zm && (pelny(sc) || sc.sync));
  const czeka = () => doWyslania().length + Object.keys(czytajDel()).length;
  const widoczny = id => !$(id).classList.contains("ukryty");

  function stan(){
    const b = $("sync-btn"); if (!sb){ b.classList.add("ukryty"); return; }
    b.classList.remove("ukryty");
    const n = czeka();
    b.textContent = !user ? "☁ Zaloguj" : !navigator.onLine ? "📴 Bez sieci" : blad ? "⚠ Błąd" : (trwa || n) ? "⏳ Zapisuję" : "☁ ✓";
    $("sync-form").classList.toggle("ukryty", !!user); $("sync-konto").classList.toggle("ukryty", !user);
    $("sync-opis").textContent = !user
      ? "Zaloguj się tym samym kontem co w Zadaniach RM, na telefonie i na komputerze. Scenariusz zapisany w jednym miejscu pojawi się w drugim."
      : `${user.email}. ${blad ? "Błąd: " + blad : !navigator.onLine ? "Brak sieci, wyślę po powrocie." : n ? "Czeka na wysłanie: " + n + "." : "Wszystko zsynchronizowane."}` + (ostatnia ? ` Ostatnio: ${dataPl(ostatnia)}.` : "");
  }
  function zmiana(){ stan(); clearTimeout(t); t = setTimeout(teraz, 700); }
  function usunieto(sc){ if (sc.sync){ const d = czytajDel(); d[sc.id] = Date.now(); zapiszDel(d); } zmiana(); }

  async function teraz(){
    if (!sb || !user || !navigator.onLine) return stan();
    if (trwa){ ponow = true; return; }
    trwa = true; blad = ""; stan();
    try {
      const uid0 = user.id;
      const del = czytajDel(), wys = doWyslania();
      const wiersze = Object.keys(del).map(id => ({wlasciciel:uid0, id, tytul:"", tekst:"", utw:0, zm:del[id], usuniety:true}))
        .concat(wys.map(s => ({wlasciciel:uid0, id:s.id, tytul:s.tytul||"", tekst:s.tekst||"", utw:s.utw||0, zm:s.zm, usuniety:false})));
      if (wiersze.length){
        const { error } = await sb.from("teleprompter").upsert(wiersze, {onConflict:"wlasciciel,id"}); if (error) throw error;
        const d2 = czytajDel(); Object.keys(del).forEach(id => { if (d2[id] === del[id]) delete d2[id]; }); zapiszDel(d2);
        wiersze.forEach(w => { const s = SC.find(x => x.id === w.id); if (s && !w.usuniety) s.sync = w.zm; });   // zm mogło się już zmienić: wtedy zostaje do wysłania
        zapiszSC();
      }
      const { data, error } = await sb.from("teleprompter").select("id,tytul,tekst,utw,zm,usuniety").limit(1000); if (error) throw error;
      const d3 = czytajDel(); let nowe = false, otwarty = false;
      data.forEach(r => {
        const s = SC.find(x => x.id === r.id);
        if (d3[r.id] || (s && s.sync !== s.zm)) return;          // moja zmiana jeszcze czeka
        if (r.usuniety){ if (s){ SC = SC.filter(x => x !== s); nowe = true; if (r.id === aktywny) otwarty = true; } return; }
        if (s && r.zm === s.zm) return;
        if (s){ if (s.tekst !== r.tekst){ s.poz = 0; s.kw = null; } Object.assign(s, {tytul:r.tytul, tekst:r.tekst, zm:r.zm, sync:r.zm}); }
        else SC.push({id:r.id, tytul:r.tytul, tekst:r.tekst, utw:r.utw, zm:r.zm, sync:r.zm});
        nowe = true; if (r.id === aktywny) otwarty = true;
      });
      if (nowe){
        zapiszSC();
        if (widoczny("lista")) rysujListe();
        else if (otwarty && widoczny("edycja")){ if (biezacy()) wczytajZmiane(); else otworzListe(); }   // w trakcie czytania nic nie ruszamy
      }
      ostatnia = Date.now();
    } catch(e){ blad = (e && e.message) || String(e); }
    trwa = false; stan();
    if (ponow || (!blad && czeka())){ ponow = false; clearTimeout(t); t = setTimeout(teraz, 700); }
  }

  function poZalogowaniu(){
    // inne konto na tym urządzeniu: wszystko wysyłamy od nowa
    if (localStorage.getItem("tp_konto") !== user.id){ SC.forEach(s => delete s.sync); zapiszSC(); zapiszDel({}); localStorage.setItem("tp_konto", user.id); }
    if (kanal) sb.removeChannel(kanal);
    let o = null;
    kanal = sb.channel("rm-teleprompter").on("postgres_changes", {event:"*", schema:"public", table:"teleprompter"}, () => { clearTimeout(o); o = setTimeout(teraz, 300); }).subscribe();
    teraz();
  }
  async function init(){
    $("sync-btn").onclick = () => { $("sync-okno").classList.remove("ukryty"); stan(); };
    $("sync-zamknij").onclick = () => $("sync-okno").classList.add("ukryty");
    $("sync-teraz").onclick = teraz;
    $("sync-form").onsubmit = async e => {
      e.preventDefault(); const m = $("sync-msg"); m.textContent = "Loguję…";
      try {
        const { data, error } = await sb.auth.signInWithPassword({email:$("sync-email").value.trim().toLowerCase(), password:$("sync-haslo").value});
        if (error) throw error;
        user = data.user; $("sync-haslo").value = ""; m.textContent = ""; poZalogowaniu(); $("sync-okno").classList.add("ukryty");
      } catch(err){ m.textContent = /invalid/i.test(err.message) ? "Zły e-mail albo hasło." : "Nie udało się: " + err.message; }
    };
    $("sync-wyloguj").onclick = async () => { await sb.auth.signOut({scope:"local"}); user = null; stan(); };
    if (!cfg.supabaseUrl || !window.supabase) return stan();
    sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {auth:{persistSession:true, autoRefreshToken:true, detectSessionInUrl:false, storageKey:"tp-rm-auth"}});
    const { data } = await sb.auth.getSession(); user = data.session ? data.session.user : null;
    sb.auth.onAuthStateChange((ev, s) => { user = s ? s.user : null; stan(); });
    addEventListener("online", teraz); addEventListener("offline", stan);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) teraz(); });
    setInterval(() => { if (!document.hidden && !gra) teraz(); }, 30000);
    stan(); if (user) poZalogowaniu();
  }
  return {init, zmiana, usunieto, teraz};
})();
Sync.init();
