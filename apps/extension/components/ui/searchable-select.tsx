import { Popover as PopoverPrimitive } from '@base-ui/react/popover';
import {
  IconCheck,
  IconLoader2,
  IconPlus,
  IconSearch,
  IconSelector,
} from '@tabler/icons-react';
import { type ReactNode, useMemo, useState } from 'react';
import { cn } from '@/lib/utils';

export interface SearchableOption {
  value: string;
  label: string;
  badge?: string;
  disabled?: boolean;
  suffix?: string;
}

interface SearchableSelectProps {
  options: SearchableOption[];
  value: string;
  placeholder: string;
  searchPlaceholder: string;
  createLabel?: (query: string) => string;
  emptyCreateLabel?: string;
  allowEmptyCreate?: boolean;
  renderCreateExtra?: () => ReactNode;
  emptyHint?: string;
  disabled?: boolean;
  busy?: boolean;
  onSelect: (value: string) => void | Promise<void>;
  onCreate: (title: string) => void | Promise<void>;
}

/**
 * 带搜索、角标（如 n×m 网格）与「一键新建（标题可选）」能力的下拉选择器。
 */
export function SearchableSelect({
  options,
  value,
  placeholder,
  searchPlaceholder,
  createLabel,
  emptyCreateLabel = 'New',
  allowEmptyCreate = true,
  renderCreateExtra,
  emptyHint = 'Type a name to create one',
  disabled = false,
  busy = false,
  onSelect,
  onCreate,
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const selected = useMemo(
    () => options.find((opt) => opt.value === value) ?? null,
    [options, value]
  );

  const trimmed = query.trim();

  const filtered = useMemo(() => {
    if (!trimmed) return options;
    const lower = trimmed.toLowerCase();
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(lower) ||
        (opt.badge && opt.badge.toLowerCase().includes(lower))
    );
  }, [options, trimmed]);

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) setQuery('');
  };

  const handlePick = (optValue: string) => {
    setOpen(false);
    setQuery('');
    void onSelect(optValue);
  };

  const canCreate = Boolean(trimmed || allowEmptyCreate);

  const handleCreate = () => {
    if (!canCreate || busy) return;
    setOpen(false);
    setQuery('');
    void onCreate(trimmed);
  };

  const resolvedCreateText = trimmed
    ? createLabel
      ? createLabel(trimmed)
      : `Create "${trimmed}"`
    : emptyCreateLabel;

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={handleOpenChange}>
      <PopoverPrimitive.Trigger
        disabled={disabled || busy}
        className={cn(
          'flex h-(--control-h-md) w-full items-center justify-between gap-2 rounded-lg border border-input bg-transparent px-2.5 text-sm whitespace-nowrap transition-colors outline-none select-none focus-visible:border-input-focus focus-visible:ring-2 focus-visible:ring-input-focus/40 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30 dark:hover:bg-input/50'
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <span
            className={cn(
              'truncate text-left',
              !selected && 'text-muted-foreground'
            )}
          >
            {selected ? selected.label : placeholder}
          </span>
          {selected?.badge && (
            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
              {selected.badge}
            </span>
          )}
        </span>
        {busy ? (
          <IconLoader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />
        ) : (
          <IconSelector className="size-4 shrink-0 text-muted-foreground" />
        )}
      </PopoverPrimitive.Trigger>

      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner
          side="bottom"
          sideOffset={4}
          align="start"
          className="isolate z-50"
        >
          <PopoverPrimitive.Popup className="w-(--anchor-width) min-w-48 overflow-hidden rounded-lg bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none">
            {/* 搜索输入框 */}
            <div className="flex items-center gap-2 border-b border-border px-2.5 py-2">
              <IconSearch className="size-3.5 shrink-0 text-muted-foreground" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (filtered.length === 1 && !filtered[0]?.disabled) {
                      handlePick(filtered[0]!.value);
                    } else if (filtered.length === 0 && canCreate) {
                      handleCreate();
                    }
                  }
                }}
                placeholder={searchPlaceholder}
                className="w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground outline-none"
              />
            </div>

            {/* 已有列表 */}
            {filtered.length > 0 ? (
              <div className="max-h-48 overflow-y-auto p-1">
                {filtered.map((opt) => {
                  const isSelected = opt.value === value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={opt.disabled}
                      onClick={() => handlePick(opt.value)}
                      className={cn(
                        'relative flex w-full cursor-pointer items-center justify-between gap-2 rounded-md py-1.5 pr-7 pl-2 text-left text-xs transition-colors outline-none hover:bg-accent hover:text-accent-foreground disabled:pointer-events-none disabled:opacity-50',
                        isSelected && 'bg-accent/60 font-medium'
                      )}
                    >
                      <span className="truncate">
                        {opt.label}
                        {opt.suffix ? ` ${opt.suffix}` : ''}
                      </span>
                      {opt.badge && (
                        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
                          {opt.badge}
                        </span>
                      )}
                      {isSelected && (
                        <IconCheck className="absolute right-2 size-3.5 shrink-0 text-primary" />
                      )}
                    </button>
                  );
                })}
              </div>
            ) : !canCreate ? (
              <p className="px-2 py-2.5 text-center text-xs text-muted-foreground">
                {emptyHint}
              </p>
            ) : null}

            {/* 一键新建区（标题可留空，支持直接点按钮创建） */}
            {canCreate && (
              <div
                className={cn(
                  'space-y-2 p-2',
                  filtered.length > 0 && 'border-t border-border bg-muted/20'
                )}
              >
                {renderCreateExtra?.()}
                <button
                  type="button"
                  onClick={handleCreate}
                  className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-full bg-brand px-3 py-1.5 text-xs font-medium text-brand-foreground transition-colors hover:bg-brand/90"
                >
                  <IconPlus className="size-3.5 shrink-0" />
                  <span className="truncate">{resolvedCreateText}</span>
                </button>
              </div>
            )}
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
