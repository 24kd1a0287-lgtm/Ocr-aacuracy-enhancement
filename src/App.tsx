import { useCallback, useRef, useState } from 'react';
import {
  ScanLine, Upload, Loader2, CheckCircle2, AlertTriangle, XCircle,
  FileText, Gauge, Sparkles, Crop, Image as ImageIcon,
} from 'lucide-react';
import { CameraScanner } from '@/components/CameraScanner';
import { runOcrPipeline, type OcrOutcome, type PassResult } from '@/ocr/ocrEngine';
import { runCompliance, type ComplianceReport } from '@/compliance/rules';

type Phase = 'idle' | 'processing' | 'done' | 'error';

function statusIcon(status: 'pass' | 'fail' | 'warn') {
  if (status === 'pass') return <CheckCircle2 className="h-5 w-5 text-emerald-600" />;
  if (status === 'warn') return <AlertTriangle className="h-5 w-5 text-amber-500" />;
  return <XCircle className="h-5 w-5 text-rose-600" />;
}

function confidenceColor(c: number) {
  if (c >= 75) return 'text-emerald-600';
  if (c >= 55) return 'text-amber-600';
  return 'text-rose-600';
}

function App() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState({ stage: '', pct: 0 });
  const [outcome, setOutcome] = useState<OcrOutcome | null>(null);
  const [report, setReport] = useState<ComplianceReport | null>(null);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const [showAllPasses, setShowAllPasses] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFile = useCallback(async (file: File) => {
    setPhase('processing');
    setError('');
    setOutcome(null);
    setReport(null);
    setProgress({ stage: 'Starting', pct: 2 });
    setPreview(URL.createObjectURL(file));
    try {
      const result = await runOcrPipeline(file, (stage, pct) => setProgress({ stage, pct }));
      setOutcome(result);
      setReport(runCompliance(result.fields));
      setPhase('done');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong while reading the label.');
      setPhase('error');
    }
  }, []);

  const busy = phase === 'processing';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-6 py-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900">
            <ScanLine className="h-5 w-5 text-white" />
          </div>
          <div>
            <h1 className="text-lg font-semibold leading-tight">Legal Metrology Compliance Scanner</h1>
            <p className="text-sm text-slate-500">Package label OCR &amp; declaration checker</p>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-8">
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
            <div>
              <h2 className="text-base font-semibold">Scan a package label</h2>
              <p className="mt-1 text-sm text-slate-500">
                Upload a clear photo of the front and back of the pack. The scanner crops the printed label,
                corrects tilt, enhances small print and runs several OCR passes to read MRP, net quantity,
                dates and manufacturer details.
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-3">
              <CameraScanner onCapture={handleFile} disabled={busy} />
              <button
                onClick={() => inputRef.current?.click()}
                disabled={busy}
                className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                {busy ? 'Scanning…' : 'Choose photo'}
              </button>
            </div>
            <input
              ref={inputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFile(f);
                e.target.value = '';
              }}
            />
          </div>

          {busy && (
            <div className="mt-6">
              <div className="flex items-center justify-between text-sm text-slate-600">
                <span className="inline-flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-slate-400" />
                  {progress.stage}
                </span>
                <span>{progress.pct}%</span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-slate-900 transition-all duration-300"
                  style={{ width: `${progress.pct}%` }}
                />
              </div>
            </div>
          )}

          {phase === 'error' && (
            <div className="mt-6 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</div>
          )}
        </section>

        {phase === 'done' && outcome && (
          <div className="mt-8 grid gap-6 lg:grid-cols-3">
            {/* Left: image + extracted fields */}
            <div className="space-y-6 lg:col-span-2">
              {preview && (
                <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                  <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-3">
                    <ImageIcon className="h-4 w-4 text-slate-400" />
                    <h3 className="text-sm font-semibold">Scanned photo</h3>
                  </div>
                  <img src={preview} alt="Scanned package" className="max-h-72 w-full object-contain" />
                </section>
              )}

              <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-3">
                  <FileText className="h-4 w-4 text-slate-400" />
                  <h3 className="text-sm font-semibold">Extracted declarations</h3>
                </div>
                <dl className="divide-y divide-slate-100">
                  {[
                    ['MRP', outcome.fields.mrp],
                    ['Net quantity', outcome.fields.netQuantity],
                    ['Manufacturing date', outcome.fields.mfgDate],
                    ['Expiry / best before', outcome.fields.expiryDate],
                    ['Batch / lot', outcome.fields.batch],
                    ['Manufacturer', outcome.fields.manufacturer],
                    ['Address', outcome.fields.address],
                  ].map(([label, value]) => (
                    <div key={label as string} className="flex gap-4 px-5 py-3 text-sm">
                      <dt className="w-48 shrink-0 text-slate-500">{label}</dt>
                      <dd className={value ? 'font-medium' : 'italic text-slate-400'}>
                        {value || 'Not detected'}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-3">
                  <Gauge className="h-4 w-4 text-slate-400" />
                  <h3 className="text-sm font-semibold">Best OCR result</h3>
                </div>
                <div className="px-5 py-4">
                  <div className="flex items-baseline gap-3">
                    <span className={`text-3xl font-semibold ${confidenceColor(outcome.confidence)}`}>
                      {outcome.confidence.toFixed(1)}%
                    </span>
                    <span className="text-sm text-slate-500">mean word confidence of the best pass</span>
                  </div>
                  <pre className="mt-4 max-h-64 overflow-auto whitespace-pre-wrap rounded-xl bg-slate-50 p-4 text-xs leading-relaxed text-slate-700">
{outcome.text || 'No readable text found — try a sharper, well-lit photo.'}
                  </pre>
                  {outcome.passes.length > 1 && (
                    <div className="mt-4">
                      <button
                        onClick={() => setShowAllPasses((s) => !s)}
                        className="text-xs font-medium text-slate-500 underline hover:text-slate-800"
                      >
                        {showAllPasses ? 'Hide' : 'Show'} all {outcome.passes.length} OCR passes
                      </button>
                      {showAllPasses && (
                        <ul className="mt-2 space-y-1">
                          {outcome.passes.map((p: PassResult) => (
                            <li key={p.name} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-1.5 text-xs">
                              <span className="truncate text-slate-600">{p.name}</span>
                              <span className="ml-3 shrink-0 font-medium text-slate-800">
                                {p.confidence.toFixed(1)}% · {p.wordCount} words
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              </section>
            </div>

            {/* Right: label regions + compliance */}
            <div className="space-y-6">
              <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-3">
                  <Crop className="h-4 w-4 text-slate-400" />
                  <h3 className="text-sm font-semibold">Detected label regions</h3>
                </div>
                <div className="space-y-3 px-5 py-4">
                  <p className="text-xs text-slate-500">
                    {outcome.labelCount} label region{outcome.labelCount === 1 ? '' : 's'} found
                    {outcome.rotationApplied !== 0 && ` · tilt of ${outcome.rotationApplied.toFixed(1)}° corrected`}
                  </p>
                  {outcome.regions.map((r) => (
                    <figure key={r.name} className="overflow-hidden rounded-xl border border-slate-100">
                      <img src={r.dataUrl} alt={r.name} className="max-h-40 w-full object-contain bg-slate-50" />
                      <figcaption className="bg-white px-3 py-1.5 text-xs text-slate-500">{r.name}</figcaption>
                    </figure>
                  ))}
                </div>
              </section>

              {report && (
                <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
                  <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
                    <h3 className="text-sm font-semibold">Compliance check</h3>
                    <span className={`text-sm font-semibold ${confidenceColor(report.score)}`}>{report.score}%</span>
                  </div>
                  <p className="px-5 pt-3 text-xs text-slate-500">{report.summary}</p>
                  <ul className="space-y-2 px-5 py-4">
                    {report.checks.map((c) => (
                      <li key={c.id} className="flex gap-3 rounded-xl border border-slate-100 p-3">
                        {statusIcon(c.status)}
                        <div className="min-w-0">
                          <p className="text-sm font-medium">{c.label}</p>
                          <p className="mt-0.5 break-words text-xs text-slate-500">{c.detail}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

export default App;
