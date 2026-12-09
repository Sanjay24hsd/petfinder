import { Link } from 'react-router-dom';
import { Eye, PawPrint, QrCode, Search, Siren } from 'lucide-react';

const OPTIONS = [
  [PawPrint, 'My pet is lost', 'Create a lost report. AI compares it with every found pet and alerts the community.', '/report/lost', 'bg-red-100 text-red-700'],
  [Search, 'I found a pet', 'Report a found animal. AI checks lost reports and registered pets for a match.', '/found-pet', 'bg-green-100 text-green-700'],
  [QrCode, 'Scan QR / Search Pet ID', 'Scan a collar QR tag or look up a License ID immediately.', '/scan', 'bg-amber-100 text-amber-800'],
  [Eye, 'I saw a lost pet', 'Report a sighting so the owner gets notified straight away.', '/sighting', 'bg-blue-100 text-blue-700'],
  [Siren, 'Animal needs rescue', 'Injured, trapped or abandoned? Alert verified rescue partners.', '/emergency', 'bg-red-600 text-white'],
];

export default function ReportHub() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-10">
      <h1 className="text-3xl font-extrabold">What happened?</h1>
      <div className="mt-6 space-y-4">
        {OPTIONS.map(([Icon, t, d, to, tone]) => (
          <Link key={to} to={to} className="card flex items-center gap-4 !p-5 transition active:scale-[0.99]">
            <span className={`grid h-14 w-14 shrink-0 place-items-center rounded-2xl ${tone}`}><Icon className="h-7 w-7" /></span>
            <span><span className="block text-lg font-extrabold">{t}</span><span className="text-sm text-cocoa-soft">{d}</span></span>
          </Link>
        ))}
      </div>
    </div>
  );
}
