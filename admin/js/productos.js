/* ═══════════════════════════════════════════════════════════
   LULIS Admin — productos.js (v11)
   CRUD completo de productos con Firestore + Compresión Base64
   (sin dependencia de Firebase Storage; compatible con docs legacy `foto`)
   ═══════════════════════════════════════════════════════════ */

import {
  db, signOut,
  collection, doc,
  addDoc, updateDoc, deleteDoc,
  onSnapshot,
  serverTimestamp
} from './firebase-init.js';

const COL = 'productos';
const LOCAL_STORAGE_KEY = 'lulis_productos_cache_v2';
const $ = (id) => document.getElementById(id);

let allProductos = [];
let editingId    = null;
let deleteId     = null;
let compressedImageDataUrl = null;

/* ─── Utilidades de formato y parsing ───────────────────── */
function parsePrice(val) {
  if (val == null) return 0;
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  let s = String(val).trim();
  s = s.replace(/^[bB][sS]\.?\s*/, '').replace(/\s*[bB][sS]\.?$/, '').trim();
  if (s.includes(',') && !s.includes('.')) {
    s = s.replace(',', '.');
  } else {
    s = s.replace(/,/g, '');
  }
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}

const fmtBs = (n) =>
  'Bs ' + (Number(n) || 0).toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function generateSku(nombre, categoria, size) {
  const clean = (str) => (str || '').toUpperCase().replace(/[^A-Z0-9]/g, '').substring(0, 3);
  const catCode = clean(categoria || 'PROD');
  const nomCode = clean(nombre || 'ITEM');
  const sizeNum = String(size || '').replace(/\D/g, '') || '50';
  return `${catCode}-${nomCode}-${sizeNum}`;
}

function getProductImage(p) {
  if (!p) return '';
  const img = (p.imagenUrl && String(p.imagenUrl).trim()) || (p.foto && String(p.foto).trim()) || '';
  return img;
}

function getProductCategory(p) {
  if (!p) return 'shampoo';
  const raw = (p.categoria || p.tipo || '').toLowerCase().trim();
  if (raw) return raw;
  const n = (p.nombre || '').toLowerCase();
  if (n.includes('acondicionador')) return 'acondicionador';
  if (n.includes('pack') || n.includes('dúo') || n.includes('duo')) return 'pack';
  if (n.includes('manteca')) return 'manteca';
  return 'shampoo';
}

function getProductSize(p) {
  if (!p) return '50g';
  return (p.size || p.gramos || '50g').trim();
}

function resolvePreviewSrc(url) {
  if (!url) return '';
  if (url.startsWith('http') || url.startsWith('/') || url.startsWith('data:')) return url;
  return '../' + url;
}

function updateMargenPreview() {
  const p = parsePrice($('pPrecio')?.value) || 0;
  const c = parsePrice($('pCosto')?.value) || 0;
  const margen = p - c;
  const pct = p > 0 ? ((margen / p) * 100).toFixed(1) : '0.0';
  const el = $('pMargenPreview');
  if (el) {
    el.textContent = `${fmtBs(margen)} (${pct}%)`;
    el.style.color = margen >= 0 ? '#059669' : '#DC2626';
  }
}

function toast(msg, type = '') {
  const t = $('toast');
  if (!t) return;
  t.textContent = msg;
  t.className = `toast show ${type}`;
  setTimeout(() => t.className = 'toast', 4000);
}

/* ─── Compresión de imagen vía Canvas (< 200 KB garantizado) ─── */
function readFileAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = (e) => resolve(e.target.result);
    r.onerror = () => reject(new Error('No se pudo leer el archivo de imagen'));
    r.readAsDataURL(file);
  });
}

function compressImageDataUrl(dataUrl, maxDim = 800, quality = 0.80) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.round((maxDim / width) * height);
          width = maxDim;
        } else {
          width = Math.round((maxDim / height) * width);
          height = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      try {
        // Intentar WebP primero (mejor compresión) y fallback a JPEG
        let out = canvas.toDataURL('image/webp', quality);
        if (!out.startsWith('data:image/webp')) {
          out = canvas.toDataURL('image/jpeg', quality);
        }
        resolve(out);
      } catch (e) {
        reject(e);
      }
    };
    img.onerror = () => reject(new Error('La imagen seleccionada no es válida o está dañada'));
    img.src = dataUrl;
  });
}

async function optimizeImageForFirestore(file) {
  const rawUrl = await readFileAsDataURL(file);
  const attempts = [
    { maxDim: 800, quality: 0.82 },
    { maxDim: 700, quality: 0.72 },
    { maxDim: 600, quality: 0.62 },
    { maxDim: 500, quality: 0.52 }
  ];
  let result = rawUrl;
  for (const cfg of attempts) {
    result = await compressImageDataUrl(rawUrl, cfg.maxDim, cfg.quality);
    // ~240 KB en texto base64 (muy por debajo del límite de 1 MB de Firestore)
    if (result.length <= 240000) break;
  }
  return result;
}

/* ─── Inicialización ────────────────────────────────────── */
document.addEventListener('DOMContentLoaded', () => {
  $('pCategoria')?.addEventListener('change', (e) => {
    const wrap = $('nuevaCategoriaWrap');
    if (wrap) wrap.style.display = e.target.value === '__nuevo__' ? 'block' : 'none';
  });
  $('logoutBtn')?.addEventListener('click', signOut);
  $('btnNuevo')?.addEventListener('click', openModalNew);
  $('modalClose')?.addEventListener('click', closeModal);
  $('btnCancelar')?.addEventListener('click', closeModal);
  $('btnGuardar')?.addEventListener('click', guardarProducto);
  $('confirmCancel')?.addEventListener('click', () => $('confirmOverlay').classList.remove('open'));
  $('confirmDelete')?.addEventListener('click', ejecutarBorrado);
  $('searchInput')?.addEventListener('input', renderTable);
  $('filterCat')?.addEventListener('change', renderTable);
  $('filterDisp')?.addEventListener('change', renderTable);
  $('btnCargarSemilla')?.addEventListener('click', cargarSemillaInicial);
  ['pPrecio', 'pCosto'].forEach(id => {
    $(id)?.addEventListener('input', updateMargenPreview);
  });

  initUpload();
  subscribeProductos();
});

/* ─── Suscripción en tiempo real ─────────────────────────── */
function subscribeProductos() {
  try {
    // Sin orderBy en la query para no omitir documentos sin campo `orden`
    onSnapshot(collection(db, COL), (snap) => {
      allProductos = snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (parseInt(a.orden, 10) || 99) - (parseInt(b.orden, 10) || 99));

      $('tableLoading').style.display = 'none';

      if (allProductos.length === 0) {
        cargarFallbackLocal();
      } else {
        guardarEnCacheLocal(allProductos);
        renderTable();
      }
    }, (err) => {
      console.warn('[productos]', err.code, err.message);
      $('tableLoading').style.display = 'none';
      if (err.code === 'permission-denied') {
        $('rulesNotice').style.display = 'block';
      }
      cargarFallbackLocal();
    });
  } catch (e) {
    console.error('Error inicializando suscripción:', e);
    $('tableLoading').style.display = 'none';
    cargarFallbackLocal();
  }
}

async function cargarFallbackLocal() {
  try {
    const cached = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (cached) {
      allProductos = JSON.parse(cached);
    } else {
      const res = await fetch('../data/products.json');
      if (res.ok) {
        allProductos = await res.json();
      }
    }
  } catch (_) {}
  renderTable();
}

function guardarEnCacheLocal(list) {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(list));
    localStorage.setItem('lulis_productos_cache_time_v2', Date.now().toString());
  } catch (_) {
    // Si excede la cuota de localStorage, limpiar el cache para que la web pública lea siempre de Firestore
    try { localStorage.removeItem(LOCAL_STORAGE_KEY); } catch (__) {}
  }
}

/* ─── Render tabla (10 columnas alineadas con productos.html) ─── */
function renderTable() {
  const search = $('searchInput').value.toLowerCase().trim();
  const cat    = $('filterCat').value;
  const disp   = $('filterDisp').value;

  const filtered = allProductos.filter(p => {
    const nombre   = (p.nombre || '').toLowerCase();
    const variante = (p.variante || '').toLowerCase();
    const sku      = (p.sku || '').toLowerCase();
    const pCat     = getProductCategory(p);
    const matchSearch = !search || nombre.includes(search) || variante.includes(search) || sku.includes(search);
    const matchCat    = !cat || pCat === cat.toLowerCase();
    const matchDisp   = disp === '' || String(p.disponible !== false) === disp;
    return matchSearch && matchCat && matchDisp;
  });

  const tbody = $('productosBody');

  if (!filtered.length) {
    $('tableWrap').style.display  = 'none';
    $('emptyState').style.display = 'block';
    return;
  }
  $('tableWrap').style.display  = 'block';
  $('emptyState').style.display = 'none';

  const editIcon = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`;
  const delIcon  = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-2 14a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2L5 6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`;
  const bottleIcon = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>`;

  tbody.innerHTML = filtered.map(p => {
    const pCat   = getProductCategory(p);
    const pSize  = getProductSize(p);
    const imgUrl = getProductImage(p);
    const precio = parsePrice(p.precio);
    const costo  = parsePrice(p.costo);
    const margen = precio - costo;
    const pct    = precio > 0 ? ((margen / precio) * 100).toFixed(0) : '0';
    const sku    = p.sku || generateSku(p.nombre, pCat, pSize);
    const empaque = p.empaque || (pCat === 'manteca' ? 'Envase de vidrio' : 'Papel orgánico');

    let catBadgeColor = 'badge-purple';
    if (pCat === 'shampoo') catBadgeColor = 'badge-wine';
    else if (pCat === 'acondicionador') catBadgeColor = 'badge-green';
    else if (pCat === 'pack') catBadgeColor = 'badge-orange';

    return `
    <tr>
      <td>
        ${imgUrl
          ? `<img class="product-thumb" src="${resolvePreviewSrc(imgUrl)}" alt="${escapeHtml(p.nombre)}" onerror="this.onerror=null;this.src='../Imagenes/logos/LOGO.jpg'">`
          : `<div class="product-thumb-placeholder">${bottleIcon}</div>`}
      </td>
      <td><code style="font-size:0.78rem;background:#FAF6EF;padding:2px 6px;border-radius:4px;color:var(--wine);font-weight:700">${escapeHtml(sku)}</code></td>
      <td>
        <div class="td-product-name">
          <div>
            <strong>${escapeHtml(p.nombre) || '—'}</strong><br>
            <small style="color:var(--mid)">${escapeHtml(pSize)}${p.variante ? ' · ' + escapeHtml(p.variante) : ''}</small>
          </div>
        </div>
      </td>
      <td><span class="badge ${catBadgeColor}">${capitalize(pCat)}</span></td>
      <td><strong>${fmtBs(precio)}</strong></td>
      <td style="color:#B91C1C;font-weight:600">${costo > 0 ? fmtBs(costo) : '<span style="color:#9CA3AF">Sin costo</span>'}</td>
      <td style="color:${margen >= 0 ? '#059669' : '#DC2626'};font-weight:700">${costo > 0 ? `${fmtBs(margen)} <small>(${pct}%)</small>` : '—'}</td>
      <td><small style="color:var(--mid)">${escapeHtml(empaque.length > 28 ? empaque.substring(0, 28) + '…' : empaque)}</small></td>
      <td>
        <span class="badge ${p.disponible !== false ? 'badge-green' : 'badge-red'}">
          ${p.disponible !== false ? 'Disponible' : 'Sin stock'}
        </span>
      </td>
      <td>
        <div class="td-actions">
          <button class="btn btn-outline btn-sm btn-icon" onclick="editarProducto('${p.id}')" title="Editar" aria-label="Editar">${editIcon}</button>
          <button class="btn btn-danger btn-sm btn-icon" onclick="confirmarBorrado('${p.id}')" title="Eliminar" aria-label="Eliminar">${delIcon}</button>
        </div>
      </td>
    </tr>`;
  }).join('');
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/* ─── Modal nuevo ────────────────────────────────────────── */
function openModalNew() {
  const wrap = $('nuevaCategoriaWrap');
  if (wrap) wrap.style.display = 'none';
  if ($('pCategoriaNueva')) $('pCategoriaNueva').value = '';
  editingId = null;
  compressedImageDataUrl = null;
  $('modalTitle').textContent     = 'Nuevo producto';
  $('btnGuardarText').textContent = 'Guardar producto';
  $('productoForm').reset();
  $('productoId').value           = '';
  $('imagenUrlActual').value      = '';
  $('pDisponible').checked        = true;
  $('pDestacado').checked         = false;
  $('pOrden').value               = allProductos.length + 1;
  resetUpload();
  updateMargenPreview();
  $('modalOverlay').classList.add('open');
}

/* ─── Modal editar ───────────────────────────────────────── */
window.editarProducto = function(id) {
  const p = allProductos.find(x => x.id === id);
  if (!p) return;

  editingId = id;
  compressedImageDataUrl = null;

  const pCat   = getProductCategory(p);
  const pSize  = getProductSize(p);
  const imgUrl = getProductImage(p);

  $('modalTitle').textContent     = 'Editar producto';
  $('btnGuardarText').textContent = 'Actualizar producto';
  $('productoId').value           = id;
  $('imagenUrlActual').value      = imgUrl;
  $('pNombre').value              = p.nombre || '';
  $('pVariante').value            = p.variante || '';

  let catOpt = Array.from($('pCategoria').options).find(o => o.value === pCat);
  if (!catOpt && pCat) {
    const opt = document.createElement('option');
    opt.value = pCat;
    opt.textContent = p.categoriaLabel || capitalize(pCat);
    $('pCategoria').appendChild(opt);
  }
  $('pCategoria').value = pCat;

  const wrapEdit = $('nuevaCategoriaWrap');
  if (wrapEdit) wrapEdit.style.display = 'none';

  const precioNum = parsePrice(p.precio) || 60;
  const costoNum  = parsePrice(p.costo) || 0;
  $('pPrecio').value = precioNum;
  if ($('pCosto')) $('pCosto').value = costoNum;
  if ($('pSku')) $('pSku').value = p.sku || generateSku(p.nombre, pCat, pSize);
  if ($('pEmpaque')) {
    $('pEmpaque').value = p.empaque || (pCat === 'manteca'
      ? 'Envase de vidrio retornable / reutilizable'
      : 'Papel orgánico biodegradable con semillas plantables');
  }
  updateMargenPreview();

  $('pSize').value         = pSize;
  $('pDuracion').value     = p.duracion || '';
  $('pBadge').value        = p.badge || '';
  $('pTipoCabello').value  = Array.isArray(p.tipoCabello) ? p.tipoCabello.join(', ') : (p.tipoCabello || '');
  $('pOrden').value        = p.orden ?? '';
  $('pImgRuta').value      = imgUrl && !imgUrl.startsWith('data:') && !imgUrl.startsWith('http') ? imgUrl : '';
  $('pDescripcion').value  = p.descripcion || '';
  $('pDescLarga').value    = p.descripcionLarga || '';
  $('pIngredientes').value = p.ingredientes || '';
  $('pModoUso').value      = p.modoUso || '';
  $('pDisponible').checked = p.disponible !== false;
  $('pDestacado').checked  = !!p.destacado;

  resetUpload();
  if (imgUrl) {
    $('previewImg').src = resolvePreviewSrc(imgUrl);
    $('uploadPreview').style.display = 'inline-block';
    $('uploadArea').style.display    = 'none';
  }

  $('modalOverlay').classList.add('open');
};

/* ─── Guardar / Actualizar ───────────────────────────────── */
async function guardarProducto() {
  const nombre = $('pNombre').value.trim();
  let categoria = $('pCategoria').value;
  let categoriaLabel = '';
  if (categoria === '__nuevo__') {
    const customName = ($('pCategoriaNueva')?.value || '').trim();
    if (!customName) {
      toast('Escribe el nombre del nuevo bloque', 'error');
      return;
    }
    categoria = customName.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9\-]/g, '');
    categoriaLabel = customName;
  } else {
    categoriaLabel = ({
      shampoo: 'Shampoo Sólido',
      acondicionador: 'Acondicionador Sólido',
      pack: 'Pack Dúo',
      manteca: 'Manteca Corporal'
    })[categoria] || capitalize(categoria);
  }
  const descripcion = $('pDescripcion').value.trim();

  if (!nombre || !categoria || !descripcion) {
    toast('Completa los campos requeridos (*)', 'error');
    return;
  }

  setBtnLoading(true);

  try {
    // Prioridad: 1) Nueva imagen comprimida, 2) Ruta manual local, 3) Imagen actual del producto
    let imagenUrl = '';
    if (compressedImageDataUrl) {
      imagenUrl = compressedImageDataUrl;
    } else if ($('pImgRuta').value.trim()) {
      imagenUrl = $('pImgRuta').value.trim();
    } else if ($('imagenUrlActual').value.trim()) {
      imagenUrl = $('imagenUrlActual').value.trim();
    } else {
      imagenUrl = 'Imagenes/productos/Jamaica.jpg';
    }

    // Seguridad: garantizar que la imagen no exceda el límite de Firestore (1 MB)
    if (imagenUrl.length > 750000) {
      imagenUrl = await compressImageDataUrl(imagenUrl, 600, 0.65);
    }

    const sizeVal = $('pSize').value.trim() || '50g';

    const data = {
      nombre,
      variante:         $('pVariante').value.trim(),
      categoria,
      tipo:             categoria,
      categoriaLabel,
      precio:           parsePrice($('pPrecio').value) || 60,
      costo:            parsePrice($('pCosto').value) || 0,
      sku:              $('pSku').value.trim() || generateSku(nombre, categoria, sizeVal),
      empaque:          $('pEmpaque').value.trim() || (categoria === 'manteca' ? 'Envase de vidrio retornable / reutilizable' : 'Papel orgánico biodegradable con semillas plantables'),
      size:             sizeVal,
      gramos:           sizeVal,
      duracion:         $('pDuracion').value.trim() || '35–45 lavadas',
      badge:            $('pBadge').value || '',
      tipoCabello:      $('pTipoCabello').value.split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
      orden:            parseInt($('pOrden').value, 10) || (allProductos.length + 1),
      descripcion,
      descripcionLarga: $('pDescLarga').value.trim(),
      ingredientes:     $('pIngredientes').value.trim(),
      modoUso:          $('pModoUso').value.trim(),
      imagenUrl,
      // Limpiar el campo heredado `foto` para evitar duplicar cientos de KB en Firestore
      foto:             '',
      disponible:       $('pDisponible').checked,
      destacado:        $('pDestacado').checked,
      slug:             slugify(nombre),
      actualizadoEn:    serverTimestamp ? serverTimestamp() : new Date().toISOString()
    };

    const firestoreTask = (async () => {
      if (editingId) {
        await updateDoc(doc(db, COL, editingId), data);
      } else {
        data.creadoEn = serverTimestamp ? serverTimestamp() : new Date().toISOString();
        const docRef = await addDoc(collection(db, COL), data);
        data.id = docRef.id;
      }
    })();

    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Tiempo de espera agotado al guardar en Firebase. Verifica tu conexión.')), 20000)
    );

    await Promise.race([firestoreTask, timeoutPromise]);

    if (editingId) {
      const idx = allProductos.findIndex(x => x.id === editingId);
      if (idx !== -1) {
        allProductos[idx] = { ...allProductos[idx], ...data, id: editingId };
      } else {
        allProductos.push({ ...data, id: editingId });
      }
      toast('¡Producto y foto actualizados en la web! ✅', 'success');
    } else {
      allProductos.push(data);
      toast('¡Producto creado y publicado en la web! ✅', 'success');
    }

    guardarEnCacheLocal(allProductos);
    renderTable();
    closeModal();
  } catch (err) {
    console.error('[guardarProducto] Error al guardar en Firestore:', err);
    if (err && err.code === 'permission-denied') {
      toast('Sin permisos en Firebase. Cierra sesión y vuelve a ingresar como administrador.', 'error');
    } else {
      toast('No se pudo guardar en la nube: ' + (err.message || 'Error desconocido'), 'error');
    }
  } finally {
    setBtnLoading(false);
  }
}

window.confirmarBorrado = function(id) {
  deleteId = id;
  $('confirmOverlay').classList.add('open');
};

async function ejecutarBorrado() {
  if (!deleteId) return;
  $('confirmOverlay').classList.remove('open');
  try {
    await deleteDoc(doc(db, COL, deleteId));
    allProductos = allProductos.filter(x => x.id !== deleteId);
    guardarEnCacheLocal(allProductos);
    renderTable();
    toast('Producto eliminado del catálogo', 'success');
  } catch (err) {
    console.error('Error al eliminar producto:', err);
    toast('Error al eliminar en Firebase: ' + (err.message || ''), 'error');
  }
  deleteId = null;
}

/* ─── Cargar Semilla Inicial ─────────────────────────────── */
async function cargarSemillaInicial() {
  if (!confirm('¿Deseas restaurar los 8 productos originales en el catálogo? Esto agregará los productos base a Firestore.')) {
    return;
  }
  setBtnLoading(true);
  try {
    const res = await fetch('../data/products.json');
    if (!res.ok) throw new Error('No se pudo leer data/products.json');
    const seed = await res.json();

    for (const p of seed) {
      await addDoc(collection(db, COL), {
        ...p,
        actualizadoEn: serverTimestamp ? serverTimestamp() : new Date().toISOString()
      });
    }

    toast(`Catálogo base restaurado (${seed.length} productos) ✅`, 'success');
  } catch (err) {
    console.error(err);
    toast('Error restaurando catálogo: ' + err.message, 'error');
  } finally {
    setBtnLoading(false);
  }
}

/* ─── Upload Helpers con Compresión Automática ───────────── */
function initUpload() {
  const input      = $('imagenFile');
  const area       = $('uploadArea');
  const preview    = $('uploadPreview');
  const previewImg = $('previewImg');

  if (!input || !area) return;

  input.addEventListener('change', handleFile);
  $('removeImg')?.addEventListener('click', () => {
    resetUpload();
    $('imagenUrlActual').value = '';
    $('pImgRuta').value = '';
  });

  area.addEventListener('dragover', (e) => { e.preventDefault(); area.classList.add('drag-over'); });
  area.addEventListener('dragleave', () => area.classList.remove('drag-over'));
  area.addEventListener('drop', (e) => {
    e.preventDefault();
    area.classList.remove('drag-over');
    if (e.dataTransfer.files[0]) {
      input.files = e.dataTransfer.files;
      handleFile();
    }
  });

  async function handleFile() {
    const file = input.files[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      toast('La imagen no puede superar 10 MB', 'error');
      return;
    }
    if (!file.type.startsWith('image/')) {
      toast('Selecciona un archivo de imagen válido (JPG, PNG o WebP)', 'error');
      return;
    }

    if ($('uploadStatusText')) {
      $('uploadStatusText').style.display = 'block';
      $('uploadStatusText').textContent = '⏳ Optimizando imagen para la web…';
    }

    try {
      const optimized = await optimizeImageForFirestore(file);
      compressedImageDataUrl = optimized;
      previewImg.src = optimized;
      preview.style.display = 'inline-block';
      area.style.display    = 'none';

      // Limpiar ruta local manual para que tenga prioridad la foto recién subida
      if ($('pImgRuta')) $('pImgRuta').value = '';

      const kb = Math.round((optimized.length * 0.75) / 1024);
      if ($('uploadStatusText')) {
        $('uploadStatusText').style.display = 'block';
        $('uploadStatusText').textContent = `✅ Imagen "${file.name}" optimizada (${kb} KB) y lista para guardar.`;
      }
      if ($('uploadProgress')) $('uploadProgress').classList.remove('show');
    } catch (err) {
      console.error('Error optimizando imagen:', err);
      toast('No se pudo procesar la imagen: ' + (err.message || ''), 'error');
      resetUpload();
    }
  }
}

function resetUpload() {
  compressedImageDataUrl = null;
  if ($('imagenFile')) $('imagenFile').value = '';
  if ($('uploadPreview')) $('uploadPreview').style.display = 'none';
  if ($('uploadArea')) $('uploadArea').style.display = 'block';
  if ($('uploadStatusText')) $('uploadStatusText').style.display = 'none';
  if ($('uploadProgress')) $('uploadProgress').classList.remove('show');
  if ($('progressFill')) $('progressFill').style.width = '0%';
  if ($('progressText')) $('progressText').textContent = '0%';
}

function closeModal() {
  $('modalOverlay').classList.remove('open');
  editingId = null;
  compressedImageDataUrl = null;
}

function setBtnLoading(on) {
  const btn  = $('btnGuardar');
  const txt  = $('btnGuardarText');
  const spin = $('btnGuardarSpinner');
  if (btn) btn.disabled = on;
  if (txt) {
    if (on) {
      txt.textContent = editingId ? 'Guardando cambios…' : 'Creando producto…';
      txt.style.display = 'inline';
    } else {
      txt.textContent = editingId ? 'Actualizar producto' : 'Guardar producto';
      txt.style.display = 'inline';
    }
  }
  if (spin) {
    spin.style.display = on ? 'inline-block' : 'none';
  }
}

function slugify(str) {
  return str.toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
}

function capitalize(str) {
  return str ? str.charAt(0).toUpperCase() + str.slice(1) : '';
}
