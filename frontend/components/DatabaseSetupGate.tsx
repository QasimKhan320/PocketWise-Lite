import { useState } from 'react';
import { Database, RefreshCw } from 'lucide-react';
import { BrandLogoMark } from './BrandLogoMark.tsx';
import { DbStatus } from '../types.ts';

interface DatabaseSetupGateProps {
  dbStatus: DbStatus;
  onRetry: () => Promise<void>;
}

export function DatabaseSetupGate({ dbStatus, onRetry }: DatabaseSetupGateProps) {
  const [retrying, setRetrying] = useState(false);

  const isMissingUri =
    dbStatus.uriTarget.startsWith('Not configured') ||
    (dbStatus.error ?? '').includes('MONGODB_URI is not configured');

  const handleRetry = async () => {
    setRetrying(true);
    try {
      await onRetry();
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0F14] text-slate-100 flex items-center justify-center p-6">
      <div className="w-full max-w-xl bg-[#131A22] border border-[#222C38] rounded-xl p-8">
        <div className="flex items-center gap-3 mb-6">
          <BrandLogoMark size="md" />
          <div>
            <h1 className="text-xl font-semibold text-slate-100">
              {isMissingUri ? 'Configure MongoDB Atlas' : 'Connect MongoDB Atlas'}
            </h1>
            <p className="text-sm text-slate-400">
              PocketWise Lite requires MongoDB Atlas:{' '}
              <span className="font-mono text-xs text-emerald-400 break-all">
                {dbStatus.uriTarget}
              </span>
            </p>
          </div>
        </div>

        <div className="py-4 border-y border-[#222C38] mb-6 text-sm text-slate-300 space-y-2.5">
          <div className="flex items-center gap-2 font-medium text-slate-100">
            <Database className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <span>
              Waiting for MongoDB Atlas database{' '}
              <span className="font-mono text-emerald-300">{dbStatus.dbName}</span>
            </span>
          </div>
          {dbStatus.error && (
            <p className="font-mono text-xs text-red-300 bg-red-950/50 border border-red-500/35 rounded-lg px-3 py-2 break-words">
              {dbStatus.error}
            </p>
          )}
        </div>

        {isMissingUri ? (
          <ol className="space-y-3 text-sm text-slate-400 mb-6 list-decimal list-inside">
            <li>
              Set{' '}
              <span className="font-mono text-xs bg-[#0F141B] border border-[#222C38] text-slate-200 px-1.5 py-0.5 rounded">
                MONGODB_URI
              </span>{' '}
              in your environment or <span className="font-medium text-slate-100">Settings &gt; Secrets</span>{' '}
              using your MongoDB Atlas{' '}
              <span className="font-mono text-xs bg-[#0F141B] border border-[#222C38] text-slate-200 px-1.5 py-0.5 rounded">
                mongodb+srv://...
              </span>{' '}
              connection string.
            </li>
            <li>
              Optionally set{' '}
              <span className="font-mono text-xs bg-[#0F141B] border border-[#222C38] text-slate-200 px-1.5 py-0.5 rounded">
                MONGODB_DB_NAME
              </span>{' '}
              (defaults to{' '}
              <span className="font-mono text-xs bg-[#0F141B] border border-[#222C38] text-slate-200 px-1.5 py-0.5 rounded">
                pocketwise_lite
              </span>
              ).
            </li>
            <li>
              Restart or click <span className="font-medium text-slate-100">Retry Connection</span> once your Atlas URI is configured.
            </li>
          </ol>
        ) : (
          <ol className="space-y-3 text-sm text-slate-400 mb-6 list-decimal list-inside">
            <li>
              In <span className="font-medium text-slate-100">MongoDB Atlas</span>, go to{' '}
              <span className="font-medium text-slate-100">Security &rarr; Network Access</span> and
              ensure your runtime IP or{' '}
              <span className="font-mono text-xs bg-[#0F141B] border border-[#222C38] text-slate-200 px-1.5 py-0.5 rounded">
                0.0.0.0/0
              </span>{' '}
              is active.
            </li>
            <li>
              Confirm your Atlas cluster is unpaused and the database credentials in{' '}
              <span className="font-mono text-xs bg-[#0F141B] border border-[#222C38] text-slate-200 px-1.5 py-0.5 rounded">
                MONGODB_URI
              </span>{' '}
              are valid under <span className="font-medium text-slate-100">Security &rarr; Database Access</span>.
            </li>
            <li>
              Click <span className="font-medium text-slate-100">Retry Connection</span> after saving Atlas changes.
            </li>
          </ol>
        )}

        <button
          type="button"
          onClick={handleRetry}
          disabled={retrying}
          className="inline-flex items-center gap-2 px-4 py-2.5 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${retrying ? 'animate-spin' : ''}`} />
          {retrying ? 'Checking Connection...' : 'Retry Connection'}
        </button>
      </div>
    </div>
  );
}
