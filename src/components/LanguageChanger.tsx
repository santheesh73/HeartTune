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
        className="group flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs sm:text-sm font-medium bg-white/5 hover:bg-white/10 active:bg-white/15 border border-white/10 hover:border-white/20 transition-all duration-200 text-white/90 hover:text-white shadow-sm backdrop-blur-md cursor-pointer focus:outline-none focus:ring-2 focus:ring-rose-500/40"
      >
        <Globe className="w-4 h-4 text-rose-400 group-hover:scale-110 transition-transform duration-200" />
        <span className="truncate max-w-[120px]">
          {currentOption.label}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-white/60 transition-transform duration-200 ${
            isOpen ? 'rotate-180 text-white' : ''
          }`}
        />
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: -6 }}
            transition={{ duration: 0.15, ease: 'easeOut' }}
            role="listbox"
            aria-label="Language options"
            className="absolute right-0 mt-2 w-48 rounded-2xl bg-[#141416]/95 backdrop-blur-2xl border border-white/10 shadow-2xl p-1.5 z-50 focus:outline-none"
          >
            <div className="px-2.5 py-1.5 text-[11px] font-semibold text-white/40 uppercase tracking-wider">
              Select Language
            </div>
            <div className="flex flex-col gap-0.5 max-h-[300px] overflow-y-auto custom-scrollbar">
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
                    className={`flex items-center justify-between w-full px-2.5 py-2 rounded-xl text-xs sm:text-sm transition-all text-left cursor-pointer ${
                      isSelected
                        ? 'bg-rose-500/15 text-rose-300 font-semibold shadow-inner'
                        : 'text-white/80 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <div className="flex flex-col">
                      <span className="leading-tight">{option.label}</span>
                      {option.id !== 'all' && option.id !== 'english' && (
                        <span className="text-[10px] text-white/40 leading-tight">
                          {option.nativeLabel}
                        </span>
                      )}
                    </div>
                    {isSelected && (
                      <Check className="w-4 h-4 text-rose-400 shrink-0 ml-2" />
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
