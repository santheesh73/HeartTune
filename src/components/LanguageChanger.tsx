'use client'

import { useEffect, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Globe, ChevronDown, Check } from 'lucide-react'
import { useLanguage, type AppLanguage } from '../context/LanguageContext'

interface LanguageOption {
  id: AppLanguage
  label: string
  nativeLabel: string
}

const LANGUAGE_OPTIONS: LanguageOption[] = [
  { id: 'all', label: 'All', nativeLabel: 'All Languages' },
  { id: 'tamil', label: 'Tamil', nativeLabel: 'தமிழ்' },
  { id: 'hindi', label: 'Hindi', nativeLabel: 'हिंदी' },
  { id: 'telugu', label: 'Telugu', nativeLabel: 'తెలుగు' },
  { id: 'malayalam', label: 'Malayalam', nativeLabel: 'മലയാളം' },
  { id: 'kannada', label: 'Kannada', nativeLabel: 'ಕನ್ನಡ' },
  { id: 'punjabi', label: 'Punjabi', nativeLabel: 'ਪੰਜਾਬੀ' },
  { id: 'english', label: 'English', nativeLabel: 'English' },
]

export default function LanguageChanger({ className = '' }: { className?: string }) {
  const { language, setLanguage } = useLanguage()
  const [isOpen, setIsOpen] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)

  const currentOption = LANGUAGE_OPTIONS.find((opt) => opt.id === language) || LANGUAGE_OPTIONS[0]

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false)
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setIsOpen(false)
      }
    }

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside)
      document.addEventListener('keydown', handleKeyDown)
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen])

  return (
    <div ref={dropdownRef} className={`relative inline-block text-left ${className}`.trim()}>
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label="Select language"
        className={`group flex items-center gap-2 px-3.5 py-1.5 sm:px-4 sm:py-2 rounded-full text-xs sm:text-sm font-medium transition-all duration-200 cursor-pointer backdrop-blur-xl select-none border focus:outline-none focus-visible:outline-none ${
          isOpen
            ? 'bg-rose-500/15 border-rose-500/60 text-white shadow-[0_0_20px_rgba(225,29,72,0.3)] ring-2 ring-rose-500/30'
            : 'bg-white/[0.06] hover:bg-white/[0.1] active:bg-white/[0.14] border-white/10 hover:border-rose-500/40 text-white/90 hover:text-white shadow-sm'
        }`}
      >
        <div
          className={`transition-transform duration-300 flex items-center justify-center ${
            isOpen ? 'scale-110 text-rose-400' : 'text-rose-400 group-hover:scale-110 group-hover:text-rose-300'
          }`}
        >
          <Globe className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
        </div>
        <span className="truncate max-w-[100px] sm:max-w-[120px] font-semibold tracking-wide leading-none">
          {currentOption.label}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 transition-transform duration-250 ease-out ${
            isOpen ? 'rotate-180 text-rose-400' : 'text-white/50 group-hover:text-white/80'
          }`}
        />
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: -6 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            role="listbox"
            aria-label="Language options"
            className="absolute right-0 top-full mt-2 w-60 sm:w-64 max-w-[calc(100vw-2rem)] rounded-2xl bg-[#121215]/95 backdrop-blur-2xl border border-white/10 shadow-[0_20px_50px_rgba(0,0,0,0.85),0_0_25px_rgba(225,29,72,0.15)] p-2 z-50 origin-top-right focus:outline-none"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-3 py-2 mb-1.5 border-b border-white/[0.06]">
              <span className="text-[11px] font-bold text-white/50 tracking-wider uppercase flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-rose-400" />
                Select Language
              </span>
              <span className="text-[10px] text-white/35 font-medium px-1.5 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.05]">
                {LANGUAGE_OPTIONS.length}
              </span>
            </div>

            {/* Options List */}
            <div className="flex flex-col gap-1 max-h-[310px] overflow-y-auto lang-dropdown-scroll pr-1">
              {LANGUAGE_OPTIONS.map((option) => {
                const isSelected = option.id === language

                return (
                  <button
                    key={option.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      setLanguage(option.id)
                      setIsOpen(false)
                    }}
                    className={`group flex items-center justify-between w-full px-3 py-2 rounded-xl text-left transition-all duration-150 cursor-pointer ${
                      isSelected
                        ? 'bg-rose-500/15 border border-rose-500/35 text-white shadow-[0_0_12px_rgba(225,29,72,0.12)]'
                        : 'hover:bg-white/[0.07] border border-transparent text-white/80 hover:text-white'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`w-1.5 h-1.5 rounded-full shrink-0 transition-all ${
                          isSelected
                            ? 'bg-rose-400 shadow-[0_0_6px_rgba(225,29,72,0.9)] scale-110'
                            : 'bg-white/20 group-hover:bg-white/40'
                        }`}
                      />
                      <div className="flex flex-col min-w-0">
                        <span
                          className={`text-xs sm:text-sm leading-tight font-medium truncate ${
                            isSelected ? 'text-white font-semibold' : 'text-white/90'
                          }`}
                        >
                          {option.label}
                        </span>
                        <span
                          className={`text-[11px] leading-tight truncate transition-colors mt-0.5 ${
                            isSelected
                              ? 'text-rose-300/80 font-medium'
                              : 'text-white/40 group-hover:text-white/60'
                          }`}
                        >
                          {option.nativeLabel}
                        </span>
                      </div>
                    </div>

                    {isSelected && (
                      <div className="w-5 h-5 rounded-full bg-rose-500/25 border border-rose-500/40 flex items-center justify-center shrink-0 ml-2 shadow-[0_0_8px_rgba(225,29,72,0.3)]">
                        <Check className="w-3 h-3 text-rose-300 stroke-[2.5]" />
                      </div>
                    )}
                  </button>
                )
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
