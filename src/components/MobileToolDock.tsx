import React from 'react';
import { LucideIcon, X } from 'lucide-react';

export interface MobileDockTool {
  id: string;
  label: string;
  icon: LucideIcon;
  badge?: string | number;
  disabled?: boolean;
  content: React.ReactNode;
}

interface MobileToolDockProps {
  tools: MobileDockTool[];
  activeToolId: string | null;
  onSelectTool: (id: string | null) => void;
  headerExtra?: React.ReactNode;
}

export function MobileToolDock({
  tools,
  activeToolId,
  onSelectTool,
  headerExtra,
}: MobileToolDockProps) {
  const activeTool = tools.find((t) => t.id === activeToolId) || null;

  return (
    <div className="lg:hidden shrink-0 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0E1420]/95 backdrop-blur-sm z-20 pb-[env(safe-area-inset-bottom)]">
      {/* Expandable Settings Sheet Anchored Above Dock */}
      {activeTool && (
        <div className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1624] shadow-[0_-12px_32px_rgba(15,23,42,0.12)]">
          <div className="px-3.5 py-2 border-b border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2 bg-slate-50/80 dark:bg-slate-900/60">
            <div className="flex items-center gap-2 min-w-0">
              <activeTool.icon className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                {activeTool.label}
              </span>
              {activeTool.badge !== undefined && (
                <span className="px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-950 text-[10px] font-mono tabular-nums font-semibold text-blue-700 dark:text-blue-300">
                  {activeTool.badge}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => onSelectTool(null)}
              aria-label={`Tutup panel ${activeTool.label}`}
              className="p-1 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="max-h-[42dvh] overflow-y-auto p-3.5 space-y-3">
            {activeTool.content}
          </div>
        </div>
      )}

      {headerExtra && (
        <div className="px-3 py-1.5 border-b border-slate-100 dark:border-slate-800/70 bg-slate-50/70 dark:bg-slate-900/40">
          {headerExtra}
        </div>
      )}

      {/* Horizontal Scrollable Edit Tool Strip */}
      <div className="flex items-center gap-1.5 px-2.5 py-2 overflow-x-auto">
        {tools.map((tool) => {
          const Icon = tool.icon;
          const isOpen = tool.id === activeToolId;
          return (
            <button
              key={tool.id}
              type="button"
              disabled={tool.disabled}
              onClick={() => onSelectTool(isOpen ? null : tool.id)}
              className={`relative shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold transition-all whitespace-nowrap disabled:opacity-45 ${
                isOpen
                  ? 'border-blue-600 bg-blue-600 text-white shadow-xs'
                  : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/90 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tool.label}</span>
              {tool.badge !== undefined && (
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono tabular-nums font-bold ${
                    isOpen
                      ? 'bg-white/20 text-white'
                      : 'bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300'
                  }`}
                >
                  {tool.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
