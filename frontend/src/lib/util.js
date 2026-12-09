import { supabase } from './supabase';

export const BENGALURU = [12.9716, 77.5946];
export const SPECIES = ['Dog', 'Cat', 'Bird', 'Cow', 'Goat', 'Horse', 'Rabbit', 'Sheep', 'Pig', 'Other'];
export const PET_ANGLES = [
  { key: 'front_view', label: 'Front view' },
  { key: 'left_side', label: 'Left-side view' },
  { key: 'right_side', label: 'Right-side view' },
  { key: 'back_view', label: 'Back view' },
  { key: 'full_body', label: 'Full-body view' },
  { key: 'face_closeup', label: 'Face close-up' },
  { key: 'distinctive_markings', label: 'Distinctive markings' },
];

// Mirrors species_code() in schema.sql. Used for the license legend in the UI.
export const SPECIES_CODES = { Dog: 'D', Cat: 'C', Bird: 'B', Cow: 'O', Goat: 'G', Horse: 'H', Rabbit: 'R', Sheep: 'S', Pig: 'P', Other: 'X' };

export function haversine(lat1, lng1, lat2, lng2) {
  const r = (d) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}

export const getPosition = () =>
  new Promise((res, rej) =>
    navigator.geolocation ? navigator.geolocation.getCurrentPosition((p) => res([p.coords.latitude, p.coords.longitude]), rej, { timeout: 8000 }) : rej(new Error('Geolocation unavailable')));

export const fmtDate = (d) => (d ? new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '');
export const fmtDay = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { dateStyle: 'medium' }) : '');

/** Escape user text before putting it into generated HTML (print windows). */
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Shrink phone photos (often 5-12 MB) to max 1280 px JPEG before checking and uploading. */
export async function compressImage(file, max = 1280, quality = 0.85) {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', quality));
    return blob ? new File([blob], `${file.name.replace(/\.\w+$/, '')}.jpg`, { type: 'image/jpeg' }) : file;
  } catch { return file; }
}

/** Upload files to the pet-photos bucket under <uid>/<folder>/ and return public URLs. */
export async function uploadPhotos(files, uid, folder = 'reports') {
  const urls = [];
  for (const f of files) {
    const ext = (f.name.split('.').pop() || 'jpg').toLowerCase();
    const path = `${uid}/${folder}/${crypto.randomUUID()}.${ext}`;
    const { error } = await supabase.storage.from('pet-photos').upload(path, f, { contentType: f.type });
    if (error) throw error;
    urls.push(supabase.storage.from('pet-photos').getPublicUrl(path).data.publicUrl);
  }
  return urls;
}

export const copyText = async (text) => {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
};

export const reportUrl = (kind, id) => `${window.location.origin}/pets/${kind}/${id}`;
export const whatsappLink = (text) => `https://wa.me/?text=${encodeURIComponent(text)}`;
export const placeholderImg = 'data:image/svg+xml;utf8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#F6E9D2"/><text x="200" y="165" font-size="64" text-anchor="middle">🐾</text></svg>');
