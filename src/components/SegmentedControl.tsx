import { Fragment, useCallback, useId, useLayoutEffect, useRef } from 'react';
import '../styles/topbar.css';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

interface SegmentedControlProps<T extends string> {
  name?: string;
  ariaLabel: string;
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}

export function SegmentedControl<T extends string>({
  name,
  ariaLabel,
  options,
  value,
  onChange,
  className,
}: SegmentedControlProps<T>) {
  const idPrefix = useId();
  const groupName = name ?? `${idPrefix}-group`;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLSpanElement | null>(null);
  const labelRefs = useRef<Map<T, HTMLLabelElement>>(new Map());
  const wasVisibleRef = useRef(false);
  const rafOuterRef = useRef<number | null>(null);
  const rafInnerRef = useRef<number | null>(null);
  const valueRef = useRef<T>(value);

  const cancelPendingFrames = useCallback(() => {
    if (rafOuterRef.current !== null) {
      window.cancelAnimationFrame(rafOuterRef.current);
      rafOuterRef.current = null;
    }
    if (rafInnerRef.current !== null) {
      window.cancelAnimationFrame(rafInnerRef.current);
      rafInnerRef.current = null;
    }
  }, []);

  const syncThumb = useCallback(
    (animate: boolean) => {
      const container = containerRef.current;
      const thumb = thumbRef.current;
      const activeLabel = labelRefs.current.get(valueRef.current);
      if (!container || !thumb || !activeLabel) return;

      const labelRect = activeLabel.getBoundingClientRect();
      if (labelRect.width <= 0) {
        cancelPendingFrames();
        wasVisibleRef.current = false;
        delete container.dataset.thumbReady;
        delete container.dataset.thumbAnimate;
        return;
      }

      const containerRect = container.getBoundingClientRect();
      const rawScaleX =
        container.offsetWidth > 0 ? containerRect.width / container.offsetWidth : 1;
      const scaleX = Math.abs(rawScaleX - 1) < 0.005 ? 1 : rawScaleX;
      const width = scaleX > 0 ? labelRect.width / scaleX : activeLabel.offsetWidth;
      const left =
        scaleX > 0
          ? (labelRect.left - containerRect.left) / scaleX - container.clientLeft
          : activeLabel.offsetLeft;
      const shouldAnimate = animate && wasVisibleRef.current;
      wasVisibleRef.current = true;

      if (shouldAnimate) {
        cancelPendingFrames();
        thumb.style.transition = '';
        container.dataset.thumbReady = 'true';
        container.dataset.thumbAnimate = 'true';
        thumb.style.width = `${width}px`;
        thumb.style.transform = `translateX(${left}px)`;
      } else {
        cancelPendingFrames();
        thumb.style.transition = 'none';
        delete container.dataset.thumbAnimate;
        thumb.style.width = `${width}px`;
        thumb.style.transform = `translateX(${left}px)`;
        container.dataset.thumbReady = 'true';
        // Flush layout before re-enabling transitions so first paint / dialog open never slides in.
        void thumb.offsetWidth;
        rafOuterRef.current = window.requestAnimationFrame(() => {
          rafOuterRef.current = null;
          rafInnerRef.current = window.requestAnimationFrame(() => {
            rafInnerRef.current = null;
            if (!container.isConnected) return;
            thumb.style.transition = '';
            container.dataset.thumbAnimate = 'true';
          });
        });
      }
    },
    [cancelPendingFrames],
  );

  useLayoutEffect(() => {
    valueRef.current = value;
    syncThumb(wasVisibleRef.current);
  }, [value, options, syncThumb]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    let observer: ResizeObserver | null = null;

    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        if (!cancelled) {
          syncThumb(false);
        }
      });
      observer.observe(container);
      labelRefs.current.forEach((labelEl) => observer?.observe(labelEl));
    }

    if (document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!cancelled) {
          syncThumb(false);
        }
      });
    }

    return () => {
      cancelled = true;
      observer?.disconnect();
      cancelPendingFrames();
    };
  }, [options, syncThumb, cancelPendingFrames]);

  const rootClassName = className ? `segmented ${className}` : 'segmented';

  return (
    <div ref={containerRef} className={rootClassName} role="radiogroup" aria-label={ariaLabel}>
      <span ref={thumbRef} className="segmented-thumb" aria-hidden="true" />
      {options.map((option) => {
        const inputId = `${idPrefix}-${option.value}`;
        return (
          <Fragment key={option.value}>
            <input
              type="radio"
              name={groupName}
              id={inputId}
              className="visually-hidden"
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            <label
              ref={(el) => {
                if (el) {
                  labelRefs.current.set(option.value, el);
                } else {
                  labelRefs.current.delete(option.value);
                }
              }}
              htmlFor={inputId}
            >
              <span className="segmented-label-text">{option.label}</span>
            </label>
          </Fragment>
        );
      })}
    </div>
  );
}
