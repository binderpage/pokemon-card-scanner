import {
  IconArrowBigUp,
  IconChevronUp,
  IconCommand,
  IconCornerDownLeft,
  IconOption,
} from '@tabler/icons-react';
import { Fragment } from 'react';
import { Kbd, KbdGroup } from '@/components/ui/kbd';
import { cn } from '@/lib/utils';

type ShortcutToken =
  | { kind: 'option' }
  | { kind: 'shift' }
  | { kind: 'command' }
  | { kind: 'control' }
  | { kind: 'enter' }
  | { kind: 'text'; label: string };

function parseShortcutTokens(
  shortcut: string,
  isMac: boolean
): ShortcutToken[] {
  const raw = shortcut.trim();
  if (!raw) return [];

  // Chrome 在 macOS 上返回的快捷键常为连写符号（如 "⌥⇧A"、"⌘⇧P"），Windows/Linux 则为 "Alt+Shift+A"
  const parts = raw.includes('+')
    ? raw
        .split('+')
        .map((part) => part.trim())
        .filter(Boolean)
    : Array.from(raw).reduce<string[]>((acc, ch) => {
        if ('⌘⌥⇧⌃↵'.includes(ch)) {
          acc.push(ch);
        } else {
          const prev = acc[acc.length - 1];
          if (prev && !'⌘⌥⇧⌃↵'.includes(prev)) {
            acc[acc.length - 1] = prev + ch;
          } else {
            acc.push(ch);
          }
        }
        return acc;
      }, []);

  return parts.map((part): ShortcutToken => {
    const lower = part.toLowerCase();
    if (part === '⌥' || lower === 'option' || (isMac && lower === 'alt')) {
      return { kind: 'option' };
    }
    if (part === '⇧' || (isMac && lower === 'shift')) {
      return { kind: 'shift' };
    }
    if (
      part === '⌘' ||
      lower === 'command' ||
      lower === 'cmd' ||
      lower === 'meta'
    ) {
      return { kind: 'command' };
    }
    if (
      part === '⌃' ||
      (isMac && (lower === 'ctrl' || lower === 'control' || lower === 'macctrl'))
    ) {
      return { kind: 'control' };
    }
    if (part === '↵' || (isMac && (lower === 'enter' || lower === 'return'))) {
      return { kind: 'enter' };
    }
    return { kind: 'text', label: part };
  });
}

function renderTokenIcon(token: Exclude<ShortcutToken, { kind: 'text' }>, className?: string) {
  if (token.kind === 'option') {
    return <IconOption className={className} stroke={2} aria-label="Option" />;
  }
  if (token.kind === 'shift') {
    return <IconArrowBigUp className={className} stroke={2} aria-label="Shift" />;
  }
  if (token.kind === 'command') {
    return <IconCommand className={className} stroke={2} aria-label="Command" />;
  }
  if (token.kind === 'control') {
    return <IconChevronUp className={className} stroke={2} aria-label="Control" />;
  }
  return <IconCornerDownLeft className={className} stroke={2} aria-label="Return" />;
}

export function ShortcutKeycaps({
  shortcut,
  isMac,
  variant = 'keycap',
  kbdClassName,
  className,
  title,
}: {
  shortcut: string;
  isMac: boolean;
  variant?: 'keycap' | 'inline';
  kbdClassName?: string;
  className?: string;
  title?: string;
}) {
  const tokens = parseShortcutTokens(shortcut, isMac);

  if (variant === 'inline') {
    return (
      <span
        className={cn(
          'inline-flex items-center gap-0.5 rounded bg-primary-foreground/15 px-1.5 py-0.5 font-mono text-xs leading-none font-medium text-primary-foreground',
          className
        )}
        title={title}
      >
        {tokens.map((token, idx) => {
          const prev = idx > 0 ? tokens[idx - 1] : null;
          if (token.kind === 'text') {
            return (
              <Fragment key={`txt-${idx}-${token.label}`}>
                {prev?.kind === 'text' && (
                  <span className="opacity-65" aria-hidden="true">
                    +
                  </span>
                )}
                <span className="leading-none">{token.label}</span>
              </Fragment>
            );
          }
          return (
            <span
              key={`${token.kind}-${idx}`}
              className="inline-flex size-3 shrink-0 items-center justify-center"
            >
              {renderTokenIcon(token, 'size-3 shrink-0')}
            </span>
          );
        })}
      </span>
    );
  }

  return (
    <KbdGroup className={className} title={title}>
      {tokens.map((token, idx) => {
        if (token.kind === 'text') {
          return (
            <Kbd
              key={`txt-${idx}-${token.label}`}
              className={cn(token.label.length > 1 && 'px-1.5', kbdClassName)}
            >
              {token.label}
            </Kbd>
          );
        }
        return (
          <Kbd key={`${token.kind}-${idx}`} className={kbdClassName}>
            {renderTokenIcon(token)}
          </Kbd>
        );
      })}
    </KbdGroup>
  );
}
