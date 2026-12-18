import QRCode from 'qrcode';
import { supabase } from './supabase';
import { fmtDate } from './util';

export const POSTER_SIZES = {
  instagram_square: { label: 'Instagram Square (1080×1080)', width: 1080, height: 1080 },
  story_vertical: { label: 'Instagram / WhatsApp Story (1080×1920)', width: 1080, height: 1920 },
  facebook_landscape: { label: 'Facebook Feed (1200×630)', width: 1200, height: 630 },
  x_card: { label: 'X / Twitter Card (1200×675)', width: 1200, height: 675 },
};

function loadImageCors(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function wrapLines(ctx, text, maxWidth, maxLines = 3) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  for (const w of words) {
    const test = current ? `${current} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = w;
      if (lines.length >= maxLines) break;
    } else {
      current = test;
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  return lines;
}

/** Render a visually attractive, verified rescue poster around the actual uploaded pet photo. */
export async function renderPosterBlob({
  sizeKey = 'instagram_square',
  report,
  headline,
  trackingUrl,
  cta = 'Help Find This Missing Pet – Report a Sighting on PetFinder',
  appName = 'PetFinder',
  consentedContact = '',
  brandTagline = 'Every Paw Deserves to Find Its Way Home',
  appLinksText = '',
  theme = 'lost_alert',
  story = null,
  feedbackQuote = '',
}) {
  if (theme === 'success_story' || story) {
    return renderSuccessStoryPosterBlob({
      sizeKey,
      story: story || report,
      headline,
      trackingUrl,
      feedbackQuote: feedbackQuote || story?.story || report?.story || '',
      cta: cta === 'Help Find This Missing Pet – Report a Sighting on PetFinder'
        ? 'Reuniting Pets with Families – Join PetFinder'
        : cta,
      appName,
      brandTagline,
      appLinksText,
    });
  }

  const spec = POSTER_SIZES[sizeKey] || POSTER_SIZES.instagram_square;
  const { width: W, height: H } = spec;
  const isWide = W > H;
  const isTall = H > W;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Warm cream background matching PetNova palette
  ctx.fillStyle = '#FFF8EC';
  ctx.fillRect(0, 0, W, H);

  // Header alert ribbon
  const headerH = isWide ? 96 : isTall ? 170 : 126;
  const grad = ctx.createLinearGradient(0, 0, W, headerH);
  grad.addColorStop(0, '#DC2626');
  grad.addColorStop(1, '#EA580C');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, headerH);

  // PetFinder pill logo top-right
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  const badgeW = 210;
  const badgeH = 44;
  ctx.beginPath();
  ctx.roundRect(W - badgeW - 28, 22, badgeW, badgeH, 22);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 21px "DM Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`🐾 ${appName}`, W - badgeW / 2 - 28, 51);

  // Header title
  ctx.textAlign = 'left';
  ctx.fillStyle = '#FEF3C7';
  ctx.font = `bold ${isWide ? 18 : 22}px "DM Sans", system-ui, sans-serif`;
  ctx.fillText(`URGENT MISSING PET ALERT · REPORT ${report.report_code || ''}`, 36, isWide ? 36 : 44);

  ctx.fillStyle = '#FFFFFF';
  const hText = headline || `MISSING ${String(report.species || 'PET').toUpperCase()}: ${report.pet_name || 'Help Bring Me Home'}`;
  ctx.font = `900 ${isWide ? 34 : isTall ? 46 : 40}px "Fraunces", Georgia, serif`;
  ctx.fillText(hText.slice(0, 38), 36, isWide ? 78 : isTall ? 108 : 96);

  // Layout zones
  const pad = 34;
  const footerH = isWide ? 116 : isTall ? 260 : 178;
  const bodyTop = headerH + 22;
  const bodyH = H - bodyTop - footerH - 18;

  const petPhotoUrl = report.photos?.[0] || null;
  const [petImg, qrDataUrl] = await Promise.all([
    loadImageCors(petPhotoUrl),
    QRCode.toDataURL(trackingUrl || window.location.href, { width: 220, margin: 1, color: { dark: '#3E2723', light: '#FFFFFF' } }),
  ]);
  const qrImg = await loadImageCors(qrDataUrl);

  if (isWide) {
    // Landscape split: Left = actual pet photo, Right = verified details
    const photoW = Math.round(W * 0.44);
    drawRoundedPhoto(ctx, petImg, pad, bodyTop, photoW, bodyH, 24);

    const infoX = pad + photoW + 28;
    const infoW = W - infoX - pad;
    drawDetailsCard(ctx, infoX, bodyTop, infoW, bodyH, report, consentedContact);
  } else {
    // Square or Portrait: Top = large pet photo hero, Bottom of body = compact verified facts
    const detailsH = isTall ? 310 : 175;
    const photoH = bodyH - detailsH - 18;
    drawRoundedPhoto(ctx, petImg, pad, bodyTop, W - pad * 2, photoH, 28);
    drawDetailsCard(ctx, pad, bodyTop + photoH + 18, W - pad * 2, detailsH, report, consentedContact);
  }

  // Footer: PetFinder branding + QR code + CTA (non-intrusive, pet remains focus)
  const fy = H - footerH;
  ctx.fillStyle = '#3E2723';
  ctx.fillRect(0, fy, W, footerH);

  const qrSize = isWide ? 90 : isTall ? 168 : 134;
  const qrX = W - qrSize - pad;
  const qrY = fy + Math.round((footerH - qrSize) / 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.roundRect(qrX - 6, qrY - 6, qrSize + 12, qrSize + 12, 16);
  ctx.fill();
  if (qrImg) ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize);

  const textMaxW = qrX - pad - 24;
  ctx.fillStyle = '#F97316';
  ctx.font = `bold ${isWide ? 20 : 24}px "DM Sans", system-ui, sans-serif`;
  const ctaLines = wrapLines(ctx, cta, textMaxW, 2);
  ctaLines.forEach((ln, idx) => ctx.fillText(ln, pad, fy + (isWide ? 36 : 46) + idx * (isWide ? 25 : 30)));

  ctx.fillStyle = '#FFF8EC';
  ctx.font = `600 ${isWide ? 15 : 18}px "DM Sans", system-ui, sans-serif`;
  ctx.fillText(`Scan QR or visit: ${trackingUrl}`.slice(0, 68), pad, fy + (isWide ? 84 : 114));

  ctx.fillStyle = '#E8A317';
  ctx.font = `500 ${isWide ? 13 : 15}px "DM Sans", system-ui, sans-serif`;
  const sub = appLinksText || `${appName} · ${brandTagline}`;
  ctx.fillText(sub.slice(0, 74), pad, fy + (isWide ? 104 : 146));

  return await new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/png'));
}

/** Emerald & gold celebration poster built ONLY from the verified reunion story (photo + feedback text). */
export async function renderSuccessStoryPosterBlob({
  sizeKey = 'instagram_square',
  story,
  headline,
  trackingUrl,
  feedbackQuote = '',
  cta = 'Reuniting Pets with Families – Join PetFinder',
  appName = 'PetFinder',
  brandTagline = 'Every Paw Deserves to Find Its Way Home',
  appLinksText = '',
}) {
  const spec = POSTER_SIZES[sizeKey] || POSTER_SIZES.instagram_square;
  const { width: W, height: H } = spec;
  const isWide = W > H;
  const isTall = H > W;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#ECFDF5';
  ctx.fillRect(0, 0, W, H);

  const headerH = isWide ? 96 : isTall ? 170 : 126;
  const grad = ctx.createLinearGradient(0, 0, W, headerH);
  grad.addColorStop(0, '#059669');
  grad.addColorStop(1, '#D3A10B');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, headerH);

  ctx.fillStyle = 'rgba(255,255,255,0.20)';
  const badgeW = 210;
  ctx.beginPath();
  ctx.roundRect(W - badgeW - 28, 22, badgeW, 44, 22);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 21px "DM Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`🐾 ${appName}`, W - badgeW / 2 - 28, 51);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#FDE68A';
  ctx.font = `bold ${isWide ? 18 : 22}px "DM Sans", system-ui, sans-serif`;
  ctx.fillText('HAPPY REUNION · SUCCESS STORY', 36, isWide ? 36 : 44);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `900 ${isWide ? 32 : isTall ? 44 : 38}px "Fraunces", Georgia, serif`;
  const hText = headline || `${story?.pet_name || 'Reunited Pet'} is home!`;
  ctx.fillText(hText.slice(0, 38), 36, isWide ? 78 : isTall ? 108 : 96);

  const pad = 34;
  const footerH = isWide ? 116 : isTall ? 260 : 178;
  const bodyTop = headerH + 22;
  const bodyH = H - bodyTop - footerH - 18;
  const photoUrl = story?.photo || story?.photos?.[0] || null;
  const [petImg, qrDataUrl] = await Promise.all([
    loadImageCors(photoUrl),
    QRCode.toDataURL(trackingUrl || window.location.href, { width: 220, margin: 1, color: { dark: '#064E3B', light: '#FFFFFF' } }),
  ]);
  const qrImg = await loadImageCors(qrDataUrl);

  if (isWide) {
    const photoW = Math.round(W * 0.44);
    drawRoundedPhoto(ctx, petImg, pad, bodyTop, photoW, bodyH, 24);
    drawQuoteCard(ctx, pad + photoW + 28, bodyTop, W - photoW - pad * 2 - 28, bodyH, feedbackQuote, story);
  } else {
    const quoteH = isTall ? 310 : 175;
    const photoH = bodyH - quoteH - 18;
    drawRoundedPhoto(ctx, petImg, pad, bodyTop, W - pad * 2, photoH, 28);
    drawQuoteCard(ctx, pad, bodyTop + photoH + 18, W - pad * 2, quoteH, feedbackQuote, story);
  }

  const fy = H - footerH;
  ctx.fillStyle = '#064E3B';
  ctx.fillRect(0, fy, W, footerH);

  const qrSize = isWide ? 90 : isTall ? 168 : 134;
  const qrX = W - qrSize - pad;
  const qrY = fy + Math.round((footerH - qrSize) / 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.roundRect(qrX - 6, qrY - 6, qrSize + 12, qrSize + 12, 16);
  ctx.fill();
  if (qrImg) ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize);

  const textMaxW = qrX - pad - 24;
  ctx.fillStyle = '#FDE68A';
  ctx.font = `bold ${isWide ? 20 : 24}px "DM Sans", system-ui, sans-serif`;
  wrapLines(ctx, cta, textMaxW, 2).forEach((ln, idx) =>
    ctx.fillText(ln, pad, fy + (isWide ? 36 : 46) + idx * (isWide ? 25 : 30))
  );
  ctx.fillStyle = '#ECFDF5';
  ctx.font = `600 ${isWide ? 15 : 18}px "DM Sans", system-ui, sans-serif`;
  ctx.fillText(`Scan QR or visit: ${trackingUrl}`.slice(0, 68), pad, fy + (isWide ? 84 : 114));
  ctx.fillStyle = '#FDE68A';
  ctx.font = `500 ${isWide ? 13 : 15}px "DM Sans", system-ui, sans-serif`;
  ctx.fillText((appLinksText || `${appName} · ${brandTagline}`).slice(0, 74), pad, fy + (isWide ? 104 : 146));

  return await new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/png'));
}

function drawQuoteCard(ctx, x, y, w, h, feedbackQuote, story) {
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 22);
  ctx.fill();
  ctx.strokeStyle = 'rgba(5,150,105,0.18)';
  ctx.lineWidth = 2;
  ctx.stroke();

  const p = 22;
  let cy = y + 34;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#047857';
  ctx.font = 'bold 17px "DM Sans", system-ui, sans-serif';
  ctx.fillText('VERIFIED COMMUNITY FEEDBACK', x + p, cy);
  cy += 30;

  const quote = String(feedbackQuote || '').trim();
  if (quote) {
    ctx.fillStyle = '#064E3B';
    ctx.font = '600 18px "DM Sans", system-ui, sans-serif';
    const maxLines = Math.max(1, Math.floor((h - (cy - y) - 20) / 24));
    wrapLines(ctx, `“${quote}”`, w - p * 2, maxLines).forEach((ln, i) => ctx.fillText(ln, x + p, cy + i * 24));
  } else {
    ctx.fillStyle = '#065F46';
    ctx.font = '600 18px "DM Sans", system-ui, sans-serif';
    ctx.fillText(`${story?.pet_name || 'This pet'} is safely home.`, x + p, cy);
  }

  const metaLine = [story?.pet_name, story?.species, story?.city].filter(Boolean).join(' · ');
  if (metaLine && cy + 50 < y + h) {
    ctx.fillStyle = '#047857';
    ctx.font = 'bold 16px "DM Sans", system-ui, sans-serif';
    ctx.fillText(metaLine.slice(0, 70), x + p, y + h - 16);
  }
}

function drawRoundedPhoto(ctx, img, x, y, w, h, r) {
  ctx.save();
  ctx.fillStyle = '#F6E9D2';
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
  ctx.clip();

  if (img) {
    const scale = Math.max(w / img.width, h / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  } else {
    ctx.fillStyle = '#6D4C41';
    ctx.font = 'bold 28px "DM Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Pet Photograph', x + w / 2, y + h / 2);
  }
  ctx.restore();
}

function drawDetailsCard(ctx, x, y, w, h, report, consentedContact) {
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 22);
  ctx.fill();
  ctx.strokeStyle = 'rgba(62,39,35,0.12)';
  ctx.lineWidth = 2;
  ctx.stroke();

  const p = 22;
  let cy = y + 36;
  ctx.textAlign = 'left';

  const facts = [
    ['Pet', [report.species, report.breed, report.color, report.age, report.gender].filter(Boolean).join(' · ')],
    ['Last Seen', `${[report.locality, report.landmark, report.city].filter(Boolean).join(', ')} (${fmtDate(report.last_seen) || 'Recent'})`],
    report.marks ? ['Markings', report.marks] : null,
    report.description ? ['Notes', report.description] : null,
    consentedContact ? ['Contact', consentedContact] : ['Contact', 'Submit sightings privately via QR or PetFinder link'],
  ].filter(Boolean);

  for (const [k, v] of facts) {
    if (cy > y + h - 18) break;
    ctx.fillStyle = '#C2570C';
    ctx.font = 'bold 17px "DM Sans", system-ui, sans-serif';
    ctx.fillText(`${k.toUpperCase()}:`, x + p, cy);
    const labelW = ctx.measureText(`${k.toUpperCase()}: `).width;
    ctx.fillStyle = '#3E2723';
    ctx.font = '600 18px "DM Sans", system-ui, sans-serif';
    const lines = wrapLines(ctx, v, w - p * 2 - labelW, 2);
    lines.forEach((ln, i) => {
      if (cy + i * 23 <= y + h - 14) {
        ctx.fillText(ln, i === 0 ? x + p + labelW : x + p, cy + i * 23);
      }
    });
    cy += Math.max(1, lines.length) * 24 + 8;
  }
}

/** Generate & upload all 4 poster sizes to the pet-photos Storage bucket under <uid>/campaigns/ */
export async function generateAndUploadCampaignPosters({ uid, report, story, theme = 'lost_alert', feedbackQuote = '', headline, trackingUrl, settings, consentedContact }) {
  const appLinksText = [
    settings?.android_app_url ? `Android: ${settings.android_app_url}` : '',
    settings?.ios_app_url ? `iOS: ${settings.ios_app_url}` : '',
  ].filter(Boolean).join(' · ');
  const isSuccess = theme === 'success_story' || Boolean(story);
  const cta = isSuccess
    ? (settings?.success_story_cta || 'Reuniting Pets with Families – Join PetFinder')
    : (settings?.default_cta || 'Help Find This Missing Pet – Report a Sighting on PetFinder');

  const variants = {};
  for (const sizeKey of Object.keys(POSTER_SIZES)) {
    const blob = await renderPosterBlob({
      sizeKey,
      report,
      story,
      theme,
      feedbackQuote,
      headline,
      trackingUrl,
      cta,
      appName: settings?.app_name || 'PetFinder',
      brandTagline: settings?.brand_tagline || 'Every Paw Deserves to Find Its Way Home',
      consentedContact,
      appLinksText,
    });
    if (!blob) continue;
    const sourceId = (isSuccess ? story?.id : report?.id) || 'pet';
    const path = `${uid}/campaigns/${sourceId}-${sizeKey}-${crypto.randomUUID()}.png`;
    const { error } = await supabase.storage.from('pet-photos').upload(path, blob, { contentType: 'image/png' });
    if (error) throw error;
    variants[sizeKey] = supabase.storage.from('pet-photos').getPublicUrl(path).data.publicUrl;
  }
  return variants;
}
