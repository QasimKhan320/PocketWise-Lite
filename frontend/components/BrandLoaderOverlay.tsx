import { AnimatePresence, motion } from 'motion/react';
import { BrandLogoMark } from './BrandLogoMark.tsx';

interface BrandLoaderOverlayProps {
  visible: boolean;
  message?: string;
}

export function BrandLoaderOverlay({
  visible,
  message = 'Processing...',
}: BrandLoaderOverlayProps) {
  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="brand-loader-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          role="status"
          aria-live="polite"
          aria-label={message}
          className="fixed inset-0 z-50 bg-[#0B0F14]/78 backdrop-blur-sm flex items-center justify-center p-6"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="bg-[#131A22] border border-[#263240] rounded-2xl px-8 py-7 shadow-2xl flex flex-col items-center gap-4 min-w-[220px]"
          >
            <div className="relative w-20 h-20 flex items-center justify-center">
              {/* Soft mint ambient glow */}
              <motion.div
                aria-hidden="true"
                animate={{ scale: [1, 1.12, 1], opacity: [0.35, 0.7, 0.35] }}
                transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut' }}
                className="absolute inset-1 rounded-full bg-emerald-500/20 blur-md"
              />
              {/* Rotating precision orbital ring */}
              <motion.svg
                viewBox="0 0 80 80"
                className="absolute inset-0 w-20 h-20"
                aria-hidden="true"
                animate={{ rotate: 360 }}
                transition={{ duration: 1.35, repeat: Infinity, ease: 'linear' }}
              >
                <circle
                  cx="40"
                  cy="40"
                  r="35"
                  fill="none"
                  stroke="#222C38"
                  strokeWidth="2.5"
                />
                <circle
                  cx="40"
                  cy="40"
                  r="35"
                  fill="none"
                  stroke="#10B981"
                  strokeWidth="2.75"
                  strokeLinecap="round"
                  strokeDasharray="72 160"
                />
              </motion.svg>
              {/* Centered Brand Logo */}
              <motion.div
                animate={{ scale: [0.96, 1.04, 0.96] }}
                transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut' }}
              >
                <BrandLogoMark size="lg" />
              </motion.div>
            </div>

            <div className="text-center space-y-0.5">
              <div className="text-sm font-semibold text-slate-100 tracking-tight">
                {message}
              </div>
              <div className="text-[11px] font-mono text-emerald-400/90">
                PocketWise Lite
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
