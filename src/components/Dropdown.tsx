'use client'

import React, { useState, useRef, useEffect, useCallback } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { ChevronDown } from 'lucide-react'

export interface DropdownOption {
  value: string
  label: string
  nativeLabel?: string
  disabled?: boolean
}

export interface DropdownProps {
  options: DropdownOption[]
  value?: string
  onChange: (value: string) => void
  placeholder?: string
  className?: string
  triggerClassName?: string
  menuClassName?: string
  id?: string
  ariaLabel?: string
  disabled?: boolean
}

/**
 * Reusable Select Dropdown Template matching HeartTune App Theme.
 *
 * Design Specification:
 * - Rectangular select trigger with rounded-xl corners, smooth hover, and theme accent glow when open
 * - Dropdown menu card directly underneath, matching trigger width
 * - Active item highlighted with app theme accent fill (--song-accent / rose glow)
 * - Clean vertical alignment, typography, and comfortable padding across all items
 * - Full accessibility: keyboard navigation (Enter/Space/Escape/Arrows), click-outside, ARIA roles
 */
export default function Dropdown({
  options,
  value,
  onChange,
  placeholder = 'Select',
  className = '',
  triggerClassName = '',
  menuClassName = '',
  id,
  ariaLabel = 'Select option',
  disabled = false,
}: DropdownProps) {
  const [isOpen, setIsOpen] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const [highlightedIndex, setHighlightedIndex] = useState(-1)

  const selectedOption = options.find((opt) => opt.value === value)

  // Close dropdown on click outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false)
      }
    }

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [isOpen])

  // Keyboard navigation
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (disabled) return

      if (e.key === 'Escape') {
        setIsOpen(false)
        return
      }

      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        if (!isOpen) {
          setIsOpen(true)
          const activeIdx = options.findIndex((opt) => opt.value === value)
          setHighlightedIndex(activeIdx >= 0 ? activeIdx : 0)
        } else if (highlightedIndex >= 0 && highlightedIndex < options.length) {
          const opt = options[highlightedIndex]
          if (!opt.disabled) {
            onChange(opt.value)
            setIsOpen(false)
          }
        }
        return
      }

      if (e.key === 'ArrowDown') {
        e.preventDefault()
        if (!isOpen) {
          setIsOpen(true)
          setHighlightedIndex(0)
        } else {
          setHighlightedIndex((prev) => (prev + 1 < options.length ? prev + 1 : 0))
        }
      }

      if (e.key === 'ArrowUp') {
        e.preventDefault()
        if (!isOpen) {
          setIsOpen(true)
          setHighlightedIndex(options.length - 1)
        } else {
          setHighlightedIndex((prev) => (prev - 1 >= 0 ? prev - 1 : options.length - 1))
        }
      }
    },
    [disabled, isOpen, highlightedIndex, options, value, onChange]
  )

  return (
    <div
      ref={dropdownRef}
      className={`relative inline-block text-left select-none ${className}`.trim()}
      onKeyDown={handleKeyDown}
    >
      {/* Trigger Button */}
      <button
        type="button"
        id={id}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => !disabled && setIsOpen((prev) => !prev)}
        className={`flex items-center justify-between gap-2.5 w-full px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium transition-all duration-200 cursor-pointer outline-none backdrop-blur-xl border ${
          disabled
            ? 'opacity-50 cursor-not-allowed bg-white/[0.04] border-white/5 text-white/40'
            : isOpen
            ? 'bg-[var(--song-accent-soft,rgba(255,45,85,0.12))] border-[var(--song-accent,#ff2d55)]/60 text-white shadow-[0_0_16px_var(--song-accent-glow,rgba(255,45,85,0.2))] ring-2 ring-[var(--song-accent,#ff2d55)]/20'
            : 'bg-white/[0.06] hover:bg-white/[0.1] border-white/15 hover:border-white/25 text-white/90 hover:text-white shadow-sm'
        } ${triggerClassName}`.trim()}
      >
        <span className="truncate tracking-wide text-left flex-1">
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          size={14}
          className={`shrink-0 transition-transform duration-250 ease-out ${
            isOpen ? 'rotate-180 text-[var(--song-accent-light,var(--song-accent,#ff446c))]' : 'text-white/60'
          }`}
        />
      </button>

      {/* Dropdown Menu Card */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
            role="listbox"
            aria-label={ariaLabel}
            className={`absolute left-0 top-full mt-1.5 w-full min-w-[130px] p-1 rounded-xl bg-[#141418]/95 backdrop-blur-2xl border border-white/10 shadow-[0_16px_40px_rgba(0,0,0,0.85),0_0_20px_var(--song-accent-glow,rgba(255,45,85,0.1))] z-50 flex flex-col gap-0.5 origin-top focus:outline-none overflow-hidden ${menuClassName}`.trim()}
          >
            {options.map((option, index) => {
              const isSelected = option.value === value
              const isHighlighted = highlightedIndex === index

              return (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={option.disabled}
                  onClick={() => {
                    if (!option.disabled) {
                      onChange(option.value)
                      setIsOpen(false)
                    }
                  }}
                  onMouseEnter={() => setHighlightedIndex(index)}
                  className={`flex items-center justify-between w-full px-3 py-2 rounded-lg text-xs sm:text-sm text-left transition-all duration-150 outline-none cursor-pointer ${
                    option.disabled
                      ? 'opacity-40 cursor-not-allowed text-white/40'
                      : isSelected
                      ? 'bg-[var(--song-accent-soft,rgba(255,45,85,0.18))] border border-[var(--song-accent,#ff2d55)]/35 text-white font-semibold shadow-sm'
                      : isHighlighted
                      ? 'bg-white/[0.08] text-white'
                      : 'text-white/75 hover:text-white hover:bg-white/[0.06] font-normal'
                  }`}
                >
                  <span className="truncate tracking-wide">{option.label}</span>
                  {option.nativeLabel && (
                    <span
                      className={`text-[11px] truncate ml-2 transition-colors ${
                        isSelected
                          ? 'text-[var(--song-accent-light,#ff446c)] font-medium'
                          : 'text-white/40'
                      }`}
                    >
                      {option.nativeLabel}
                    </span>
                  )}
                </button>
              )
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
