// ---------- NAROČILO MANDARIN ----------
import {
  doc, setDoc, updateDoc, deleteDoc, collection, onSnapshot, query, orderBy, limit
} from 'firebase/firestore'
import { izvoziExcel, izvoziPdf } from './izvoz.js'

const PRIVZETI_IZDELKI = [
  ['Bio Mandarine gajbica 10 kg', 20],
  ['Bio Mandarine 5 kg', 10],
  ['Bio Limone 3 kg', 10],
  ['Sveži mandarinin sok, steklenica 1 l', 4],
  ['Suhe fige iz doline Neretve 0,5 kg', 8],
  ['Bio Klementine 5 kg', 12.5],
  ['Bio Pomaranče 5 kg', 12.5],
  ['Jabolka Pink Lady 5 kg', 12.5]
]

// lokalno stanje modula
const m = {
  posiljka: null,        // { id, naslov, prihod, rok, odprto, izdelki: [{id, ime, cena}] }
  nalagam: true,
  narocila: {},          // email -> naročilo (admin vidi vse, ostali samo svoje)
  kolicine: {},          // osnutek mojega naročila: izdelekId -> količina
  spremenjeno: false,
  urejam: false,         // admin ureja pošiljko
  osnutekIzdelkov: null, // izdelki med urejanjem
  ustaviPosiljko: null,
  ustaviNarocila: null
}

let ctx = null // { s, db, render, varno, avatar }

export function jeMandarineAdmin(jaz) {
  return jaz?.vloga === 'admin' || jaz?.mandarine === true
}

const evri = (n) => (Number(n) || 0).toLocaleString('sl-SI', { style: 'currency', currency: 'EUR' })
const novId = () => Math.random().toString(36).slice(2, 9)

function cenaIz(niz) {
  const n = parseFloat(String(niz).replace(',', '.').replace(/[^\d.]/g, ''))
  return isNaN(n) ? 0 : Math.round(n * 100) / 100
}

// datumi so shranjeni kot 'YYYY-MM-DD'
const jeDatum = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '')

function lepDatum(v) {
  if (!jeDatum(v)) return v || ''
  const [l, mes, d] = v.split('-').map(Number)
  const t = new Date(l, mes - 1, d).toLocaleDateString('sl-SI', { weekday: 'long', day: 'numeric', month: 'long' })
  return t.charAt(0).toUpperCase() + t.slice(1)
}

function danes() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// naročila so zaprta, če jih admin zapre ali če je rok že mimo
function jeZaprto(p) {
  return !p.odprto || (jeDatum(p.rok) && danes() > p.rok)
}

function znesek(kolicine) {
  if (!m.posiljka) return 0
  return m.posiljka.izdelki.reduce((vsota, iz) => vsota + (kolicine?.[iz.id] || 0) * iz.cena, 0)
}

function steviloKosov(kolicine) {
  return Object.values(kolicine || {}).reduce((a, b) => a + (b || 0), 0)
}

// ---------- NALAGANJE ----------
export function zacniMandarine(kontekst) {
  ctx = kontekst
  ustaviMandarine()
  m.nalagam = true

  const q = query(collection(ctx.db, 'posiljke'), orderBy('ustvarjeno', 'desc'), limit(1))
  m.ustaviPosiljko = onSnapshot(q, (snap) => {
    const d = snap.docs[0]
    const prejsnjiId = m.posiljka?.id
    m.posiljka = d ? { id: d.id, ...d.data() } : null
    m.nalagam = false
    if (m.posiljka?.id !== prejsnjiId) poslusajNarocila()
    ctx.render()
  }, (napaka) => {
    console.error(napaka)
    m.nalagam = false
    m.napaka = napaka.code
    ctx.render()
  })
}

function poslusajNarocila() {
  if (m.ustaviNarocila) m.ustaviNarocila()
  m.ustaviNarocila = null
  m.narocila = {}
  m.kolicine = {}
  m.spremenjeno = false
  if (!m.posiljka) return

  const jaz = ctx.s.jaz
  const naMoje = (podatki) => {
    if (!m.spremenjeno) m.kolicine = { ...(podatki?.kolicine || {}) }
  }

  if (jeMandarineAdmin(jaz)) {
    m.ustaviNarocila = onSnapshot(collection(ctx.db, 'posiljke', m.posiljka.id, 'narocila'), (snap) => {
      const n = {}
      snap.forEach(d => { n[d.id] = d.data() })
      m.narocila = n
      naMoje(n[jaz.email])
      ctx.render()
    })
  } else {
    m.ustaviNarocila = onSnapshot(doc(ctx.db, 'posiljke', m.posiljka.id, 'narocila', jaz.email), (snap) => {
      m.narocila = snap.exists() ? { [jaz.email]: snap.data() } : {}
      naMoje(m.narocila[jaz.email])
      ctx.render()
    })
  }
}

export function ustaviMandarine() {
  if (m.ustaviPosiljko) m.ustaviPosiljko()
  if (m.ustaviNarocila) m.ustaviNarocila()
  m.ustaviPosiljko = null
  m.ustaviNarocila = null
  m.posiljka = null
  m.narocila = {}
  m.kolicine = {}
  m.spremenjeno = false
  m.urejam = false
}

// ---------- IZRIS ----------
export function htmlMandarine() {
  const { s, varno } = ctx
  const admin = jeMandarineAdmin(s.jaz)

  if (m.nalagam) return '<div class="nalagam"><span class="vrtavka"></span></div>'
  if (m.napaka) {
    return `<p class="opozorilo">Naročil ni mogoče prebrati (${varno(m.napaka)}). Preveri, ali so v Firestore objavljena nova pravila.</p>`
  }

  if (!m.posiljka) {
    return `
      <section class="kartica mand-junak">
        <div class="junak-oznaka">🍊 Naročilo mandarin</div>
        <p class="opomba">Trenutno ni odprtega naročila.</p>
        ${admin ? '<button class="gumb gumb-glavni polna-sirina" data-akcija="mNovaPosiljka">Ustvari prvo pošiljko</button>' : ''}
      </section>`
  }

  if (admin && m.urejam) return htmlUrejanje()

  const p = m.posiljka
  const moje = m.narocila[s.jaz.email]
  const skupaj = znesek(m.kolicine)
  const zaprto = jeZaprto(p)
  const rokMimo = p.odprto && jeDatum(p.rok) && danes() > p.rok

  return `
    <section class="kartica mand-junak">
      <div class="junak-oznaka">🍊 Naročilo mandarin</div>
      <div class="mand-naslov">${varno(p.naslov)}</div>
      ${p.prihod ? `<div class="mand-podatek">🚚 Prihod: <b>${varno(lepDatum(p.prihod))}</b></div>` : ''}
      ${p.rok ? `<div class="mand-podatek">📅 Naročila do vključno: <b>${varno(lepDatum(p.rok))}</b></div>` : ''}
      <div class="znacka ${zaprto ? 'znacka-manjka' : 'znacka-polno'} mand-znacka">
        ${zaprto ? (rokMimo ? 'Rok za naročila je potekel' : 'Naročila so zaprta') : 'Naročila so odprta'}
      </div>
      ${admin ? '<button class="povezava" data-akcija="mUredi">Uredi pošiljko in cene</button>' : ''}
    </section>

    <h2 class="naslov-sekcije">${zaprto ? 'Moje naročilo' : 'Kaj naročiš?'}</h2>
    <ul class="seznam">
      ${[...p.izdelki].sort((a, b) => (a.naVoljo === false) - (b.naVoljo === false)).map(iz => {
        const k = m.kolicine[iz.id] || 0
        const ni = iz.naVoljo === false
        return `
          <li class="izdelek ${k ? 'izbran' : ''} ${ni ? 'ni-na-zalogi' : ''}">
            <div class="izdelek-info">
              <div class="izdelek-ime">${varno(iz.ime)}</div>
              <div class="izdelek-cena">${ni ? '<span class="zaloga-oznaka">Ni na zalogi</span> · ' : ''}${evri(iz.cena)}${k ? ` · <b>${k} × = ${evri(k * iz.cena)}</b>` : ''}</div>
            </div>
            ${zaprto || (ni && !k) ? `<div class="izdelek-kolicina">${k || '–'}</div>` : `
            <div class="stevec-gumbi">
              <button data-akcija="mManj" data-izdelek="${iz.id}" ${k ? '' : 'disabled'}>−</button>
              <span>${k}</span>
              <button data-akcija="mVec" data-izdelek="${iz.id}" ${ni ? 'disabled' : ''}>+</button>
            </div>`}
          </li>`
      }).join('')}
    </ul>

    <section class="kartica mand-skupaj">
      <div class="mand-skupaj-vrstica">
        <span>Skupaj</span>
        <b>${evri(skupaj)}</b>
      </div>
      ${zaprto ? '' : `
        <button class="gumb gumb-glavni polna-sirina" data-akcija="mShrani" ${m.spremenjeno ? '' : 'disabled'}>
          ${m.spremenjeno ? (moje || steviloKosov(m.kolicine) ? 'Shrani naročilo' : 'Shrani') : (moje ? 'Naročilo je shranjeno ✓' : 'Izberi izdelke')}
        </button>
        ${m.spremenjeno ? '<p class="opomba opomba-manjka">Imaš neshranjene spremembe.</p>' : ''}
        ${moje && !m.spremenjeno ? `<p class="opomba">Naročilo lahko spreminjaš do zaključka naročil.</p>` : ''}`}
      ${moje?.placano ? '<p class="opomba mand-placano">✓ Plačano</p>' : ''}
    </section>

    ${admin ? htmlPregled() : ''}
  `
}

function htmlPregled() {
  const { s, varno } = ctx
  const p = m.posiljka
  const narocila = Object.entries(m.narocila)
    .filter(([, n]) => steviloKosov(n.kolicine) > 0)
    .sort((a, b) => (a[1].ime || '').localeCompare(b[1].ime || '', 'sl'))

  const poIzdelkih = p.izdelki.map(iz => {
    const kolicina = narocila.reduce((v, [, n]) => v + (n.kolicine?.[iz.id] || 0), 0)
    return { ...iz, kolicina }
  }).filter(iz => iz.kolicina > 0)

  const vse = poIzdelkih.reduce((v, iz) => v + iz.kolicina * iz.cena, 0)
  const placano = narocila.filter(([, n]) => n.placano).reduce((v, [, n]) => v + znesek(n.kolicine), 0)
  const brezNarocila = s.igralci.filter(i => !narocila.some(([e]) => e === i.email))

  return `
    <h2 class="naslov-sekcije">Pregled vseh naročil · ${narocila.length}</h2>
    <section class="kartica">
      ${narocila.length ? `
        <div class="izvoz-gumbi">
          <span>Izvozi:</span>
          <button class="gumb-majhen sekundarni" data-akcija="mIzvozPdf">📄 PDF</button>
          <button class="gumb-majhen sekundarni" data-akcija="mIzvozExcel">📊 Excel</button>
        </div>` : ''}
      ${poIzdelkih.length ? `
        <table class="mand-tabela">
          ${poIzdelkih.map(iz => `
            <tr><td>${varno(iz.ime)}</td><td class="st">${iz.kolicina} ×</td><td class="st">${evri(iz.kolicina * iz.cena)}</td></tr>`).join('')}
          <tr class="vsota"><td>Skupaj</td><td></td><td class="st">${evri(vse)}</td></tr>
        </table>
        <p class="opomba">Plačano: <b>${evri(placano)}</b> · Odprto: <b>${evri(vse - placano)}</b></p>
      ` : '<p class="opomba">Ni še nobenega naročila.</p>'}
    </section>

    ${narocila.length ? `
      <ul class="seznam">
        ${narocila.map(([email, n]) => `
          <li class="igralec ${n.placano ? 'pride' : ''}">
            ${ctx.avatar(n.ime || email)}
            <div class="igralec-info">
              <div class="igralec-ime">${varno(n.ime || email)}</div>
              <div class="igralec-status mand-postavke">
                ${p.izdelki.filter(iz => n.kolicine?.[iz.id]).map(iz => `${n.kolicine[iz.id]} × ${varno(iz.ime)}`).join('<br>')}
              </div>
              <div class="igralec-status"><b>${evri(znesek(n.kolicine))}</b></div>
            </div>
            <button class="gumb-majhen ${n.placano ? '' : 'sekundarni'}" data-akcija="mPlacano" data-email="${email}">
              ${n.placano ? '✓ Plačano' : 'Plačano?'}
            </button>
          </li>`).join('')}
      </ul>` : ''}

    ${brezNarocila.length ? `<p class="opomba">Še niso naročili: ${brezNarocila.map(i => varno(i.ime)).join(', ')}</p>` : ''}

    <section class="kartica mand-admin">
      <h2>Nova pošiljka</h2>
      <p class="opomba">Ko je ta pošiljka razdeljena, začni novo. Izdelki in cene se prenesejo, naročila se začnejo od začetka. Stara naročila ostanejo shranjena.</p>
      <button class="gumb gumb-sekundarni polna-sirina" data-akcija="mNovaPosiljka">Začni novo pošiljko</button>
    </section>
  `
}

function htmlUrejanje() {
  const { varno } = ctx
  const p = m.posiljka
  const izdelki = m.osnutekIzdelkov || p.izdelki
  return `
    <form class="kartica obrazec mand-uredi" id="mUrediObrazec">
      <h2>Uredi pošiljko</h2>
      <label>Naslov<input id="m-naslov" name="naslov" value="${varno(p.naslov)}" autocomplete="off"></label>
      <div class="mand-datumi">
        <label>🚚 Prihod<input id="m-prihod" name="prihod" type="date" value="${jeDatum(p.prihod) ? p.prihod : ''}"></label>
        <label>📅 Naročila do vključno<input id="m-rok" name="rok" type="date" value="${jeDatum(p.rok) ? p.rok : ''}"></label>
      </div>
      <p class="opomba">Po roku se naročila samodejno zaprejo. Datum lahko pustiš prazen.</p>
      <label class="stikalo"><input type="checkbox" name="odprto" ${p.odprto ? 'checked' : ''}> Naročila so odprta</label>

      <h3 class="mand-podnaslov">Izdelki in cene (€)</h3>
      ${izdelki.map(iz => `
        <div class="mand-izdelek-vrstica ${iz.naVoljo === false ? 'ni-na-zalogi' : ''}" data-id="${iz.id}">
          <input class="mand-ime" id="m-ime-${iz.id}" name="ime-${iz.id}" value="${varno(iz.ime)}" placeholder="Ime izdelka" autocomplete="off">
          <div class="mand-izdelek-spodaj">
            <label class="mand-cena">€<input id="m-cena-${iz.id}" name="cena-${iz.id}" value="${iz.cena ? String(iz.cena).replace('.', ',') : ''}" inputmode="decimal" placeholder="Cena" autocomplete="off"></label>
            <label class="stikalo zaloga"><input type="checkbox" name="zaloga-${iz.id}" ${iz.naVoljo === false ? '' : 'checked'}> Na zalogi</label>
            <button type="button" class="gumb-majhen sekundarni" data-akcija="mOdstraniIzdelek" data-izdelek="${iz.id}" title="Odstrani izdelek">✕</button>
          </div>
        </div>`).join('')}
      <button type="button" class="gumb gumb-sekundarni" data-akcija="mDodajIzdelek">+ Dodaj nov izdelek</button>
      <p class="opomba">Izdelek, ki ga začasno ni, raje označi kot »ni na zalogi« (odstrani kljukico), kot da ga izbrišeš. Tako ostane v obstoječih naročilih in ga pozneje samo spet vklopiš.</p>

      <div class="uredi-gumbi">
        <button class="gumb gumb-glavni" type="submit">Shrani</button>
        <button class="gumb gumb-sekundarni" type="button" data-akcija="mPrekliciUrejanje">Prekliči</button>
      </div>
    </form>
  `
}

// prebere trenutne vnose izdelkov iz obrazca (da se ob dodajanju/brisanju ne izgubijo)
function preberiIzdelke(form) {
  return [...form.querySelectorAll('.mand-izdelek-vrstica')].map(v => ({
    id: v.dataset.id,
    ime: v.querySelector(`[name="ime-${v.dataset.id}"]`).value.trim(),
    cena: cenaIz(v.querySelector(`[name="cena-${v.dataset.id}"]`).value),
    naVoljo: v.querySelector(`[name="zaloga-${v.dataset.id}"]`).checked
  }))
}

// ---------- DOGODKI ----------
// vrne true, če je bil klik obdelan
export async function mandarineKlik(akcija, el) {
  const { s, db, render } = ctx
  const admin = jeMandarineAdmin(s.jaz)
  const izdelek = el.dataset.izdelek

  switch (akcija) {
    case 'mVec':
      m.kolicine[izdelek] = (m.kolicine[izdelek] || 0) + 1
      m.spremenjeno = true
      render()
      return true
    case 'mManj':
      m.kolicine[izdelek] = Math.max(0, (m.kolicine[izdelek] || 0) - 1)
      if (!m.kolicine[izdelek]) delete m.kolicine[izdelek]
      m.spremenjeno = true
      render()
      return true
    case 'mShrani': {
      const ref = doc(db, 'posiljke', m.posiljka.id, 'narocila', s.jaz.email)
      const kolicine = Object.fromEntries(Object.entries(m.kolicine).filter(([, k]) => k > 0))
      m.spremenjeno = false
      if (Object.keys(kolicine).length) {
        const prej = m.narocila[s.jaz.email]
        await setDoc(ref, {
          ime: s.jaz.ime,
          kolicine,
          skupaj: znesek(kolicine),
          placano: prej?.placano || false,
          cas: new Date()
        })
      } else {
        await deleteDoc(ref)
      }
      render()
      return true
    }
    case 'mIzvozExcel':
    case 'mIzvozPdf': {
      if (!admin) return true
      const opis = []
      if (m.posiljka.prihod) opis.push('Prihod: ' + lepDatum(m.posiljka.prihod))
      if (m.posiljka.rok) opis.push('Naročila do vključno: ' + lepDatum(m.posiljka.rok))
      if (akcija === 'mIzvozPdf') {
        izvoziPdf(m.posiljka, m.narocila, opis)
      } else {
        el.disabled = true
        el.textContent = 'Pripravljam ...'
        try {
          await izvoziExcel(m.posiljka, m.narocila, opis)
        } finally {
          render()
        }
      }
      return true
    }
    case 'mPlacano': {
      if (!admin) return true
      const n = m.narocila[el.dataset.email]
      await updateDoc(doc(db, 'posiljke', m.posiljka.id, 'narocila', el.dataset.email), { placano: !n?.placano })
      return true
    }
    case 'mUredi':
      m.urejam = true
      m.osnutekIzdelkov = null
      render()
      return true
    case 'mPrekliciUrejanje':
      m.urejam = false
      m.osnutekIzdelkov = null
      render()
      return true
    case 'mDodajIzdelek': {
      const f = document.getElementById('mUrediObrazec')
      m.osnutekIzdelkov = [...preberiIzdelke(f), { id: novId(), ime: '', cena: 0, naVoljo: true }]
      render()
      return true
    }
    case 'mOdstraniIzdelek': {
      const narocen = Object.values(m.narocila).some(n => n.kolicine?.[izdelek])
      if (narocen && !confirm('Ta izdelek je že v nekaterih naročilih. Če ga izbrišeš, ga izgubijo. Raje ga označi kot »ni na zalogi«. Vseeno izbrišem?')) return true
      const f = document.getElementById('mUrediObrazec')
      m.osnutekIzdelkov = preberiIzdelke(f).filter(iz => iz.id !== izdelek)
      render()
      return true
    }
    case 'mNovaPosiljka': {
      if (!admin) return true
      if (m.posiljka && !confirm('Začnem novo pošiljko? Trenutna naročila ostanejo shranjena, nova pošiljka pa se začne brez naročil.')) return true
      const izdelki = m.posiljka?.izdelki || PRIVZETI_IZDELKI.map(([ime, cena]) => ({ id: novId(), ime, cena }))
      await setDoc(doc(collection(db, 'posiljke')), {
        naslov: m.posiljka ? 'Nova pošiljka mandarin z Neretve' : 'Pošiljka mandarin z Neretve',
        prihod: '',
        rok: '',
        odprto: true,
        izdelki,
        ustvarjeno: new Date(),
        ustvaril: s.jaz.ime
      })
      m.urejam = true // takoj odpri urejanje, da vneseš datuma
      return true
    }
  }
  return false
}

export async function mandarineSubmit(f) {
  if (f.id !== 'mUrediObrazec') return false
  const { db } = ctx
  const izdelki = preberiIzdelke(f).filter(iz => iz.ime)
  if (!izdelki.length) {
    alert('Dodaj vsaj en izdelek.')
    return true
  }
  await updateDoc(doc(db, 'posiljke', m.posiljka.id), {
    naslov: f.naslov.value.trim() || 'Naročilo mandarin',
    prihod: f.prihod.value.trim(),
    rok: f.rok.value.trim(),
    odprto: f.odprto.checked,
    izdelki
  })
  m.urejam = false
  m.osnutekIzdelkov = null
  return true
}
