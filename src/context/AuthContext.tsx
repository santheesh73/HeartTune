import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { isAuthApiError, type AuthChangeEvent, type Session } from '@supabase/supabase-js'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import { BANNED_MESSAGE, getCurrentUser, loginUser, logoutUser, signUpUser } from '../services/authService'
import { createUserProfile, getProfile, isUserBanned, updateProfile } from '../services/profileService'
import { getErrorMessage, isOffline, requireSupabase } from '../services/serviceUtils'
import type { User } from '../types'

interface AuthResult {
  error: string | null
  needsEmailConfirmation?: boolean
}

interface AuthContextType {
  user: User | null
  loading: boolean
  error: string | null
  isAuthenticated: boolean
  authAvailable: boolean
  signUp: (name: string, email: string, password: string) => Promise<AuthResult>
  login: (email: string, password: string) => Promise<AuthResult>
  /** True once the user is signed out. */
  logout: () => Promise<boolean>
  refreshUser: () => Promise<void>
  updateAvatar: (avatarUrl: string) => Promise<AuthResult>
  updateProfileDetails: (updates: { name: string; avatarUrl?: string }) => Promise<AuthResult>
}

const AuthContext = createContext<AuthContextType | null>(null)
const SUPABASE_UNAVAILABLE_MESSAGE =
  'Offline mode is active. Your session and library changes are saved on this device.'
const SIGN_IN_UNAVAILABLE_MESSAGE =
  "Can't reach HeartTune right now. Check your connection and try again."
const SESSION_ENDED_MESSAGE = 'Your session has ended. Please sign in again.'
const LOCAL_AUTH_SESSION_KEY = 'hearttune-auth:session'
const LOCAL_AUTH_USERS_KEY = 'hearttune-auth:users'

interface LocalAuthRecord {
  id: string
  email: string
  name: string
  avatar?: string
}

function isSupabaseNetworkError(error: unknown) {
  const message = getErrorMessage(error).toLowerCase()
  return (
    message.includes('failed to fetch') ||
    message.includes('networkerror') ||
    message.includes('supabase is not configured')
  )
}

function buildAvatar(name: string) {
  const seed = encodeURIComponent(name || 'HeartTune User')
  return `/avatars/avatar-${(seed.length % 4) + 1}.svg`
}

function readLocalAuthUsers(): LocalAuthRecord[] {
  if (typeof window === 'undefined') return []

  try {
    const raw = window.localStorage.getItem(LOCAL_AUTH_USERS_KEY)
    return raw ? (JSON.parse(raw) as LocalAuthRecord[]) : []
  } catch {
    return []
  }
}

function writeLocalAuthUsers(users: LocalAuthRecord[]) {
  if (typeof window === 'undefined') return

  try {
    window.localStorage.setItem(LOCAL_AUTH_USERS_KEY, JSON.stringify(users))
  } catch {
    // Ignore storage failures so offline auth never crashes the app.
  }
}

function readLocalSession(): User | null {
  if (typeof window === 'undefined') return null

  try {
    const raw = window.localStorage.getItem(LOCAL_AUTH_SESSION_KEY)
    const saved = raw ? (JSON.parse(raw) as User) : null
    // Device-only accounts have no password, so they are only valid without Supabase.
    if (isSupabaseConfigured && saved?.id?.startsWith('local-')) return null
    return saved
  } catch {
    return null
  }
}

function setSessionCookie(hasSession: boolean) {
  if (typeof document === 'undefined') return
  try {
    if (hasSession) {
      document.cookie = 'hearttune-session=1; path=/; max-age=2592000; SameSite=Lax'
    } else {
      document.cookie = 'hearttune-session=; path=/; max-age=0; SameSite=Lax'
    }
  } catch {
    // Non-fatal
  }
}

function writeLocalSession(nextUser: User | null) {
  if (typeof window === 'undefined') return

  try {
    if (nextUser) {
      window.localStorage.setItem(LOCAL_AUTH_SESSION_KEY, JSON.stringify(nextUser))
      setSessionCookie(true)
    } else {
      window.localStorage.removeItem(LOCAL_AUTH_SESSION_KEY)
      setSessionCookie(false)
    }
  } catch {
    // Ignore storage failures so auth state updates stay non-fatal.
  }
}

function upsertLocalUser(email: string, name?: string, avatar?: string): User {
  const normalizedEmail = email.trim().toLowerCase()
  const users = readLocalAuthUsers()
  const existing = users.find((item) => item.email.toLowerCase() === normalizedEmail)
  const fallbackName = name?.trim() || existing?.name || normalizedEmail.split('@')[0] || 'HeartTune User'
  const nextUser: User = {
    id: existing?.id || `local-${normalizedEmail.replace(/[^a-z0-9]+/g, '-') || Date.now()}`,
    email: normalizedEmail,
    name: fallbackName,
    avatar: avatar || existing?.avatar || buildAvatar(fallbackName),
  }

  writeLocalAuthUsers([
    nextUser,
    ...users.filter((item) => item.id !== nextUser.id && item.email.toLowerCase() !== normalizedEmail),
  ])
  writeLocalSession(nextUser)
  return nextUser
}

/** Saves profile edits on this device, keeping the signed-in user's own id. */
function saveUserOnDevice(user: User, name: string, avatar?: string): User {
  if (!isSupabaseConfigured) return upsertLocalUser(user.email, name, avatar)
  const nextUser = { ...user, name, avatar: avatar || user.avatar }
  writeLocalSession(nextUser)
  return nextUser
}

function mapUser(session: Session | null, fullName?: string | null, avatarUrl?: string | null): User | null {
  const authUser = session?.user
  if (!authUser || !authUser.email) return null

  const fallbackName =
    fullName ||
    authUser.user_metadata?.full_name ||
    authUser.user_metadata?.name ||
    authUser.email.split('@')[0]

  return {
    id: authUser.id,
    email: authUser.email,
    name: fallbackName,
    avatar: avatarUrl || buildAvatar(fallbackName),
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [user, setUser] = useState<User | null>(() => readLocalSession())
  const [loading, setLoading] = useState(() => !readLocalSession() && isSupabaseConfigured)
  const [authAvailable, setAuthAvailable] = useState(isSupabaseConfigured)
  const [error, setError] = useState<string | null>(null)

  const endSession = useCallback(async (message: string) => {
    // A failed sign-out only means the server has already dropped the session.
    await supabase?.auth.signOut({ scope: 'local' }).catch(() => {})
    writeLocalSession(null)
    setSession(null)
    setUser(null)
    setError(message)
  }, [])

  const hydrateSessionUser = useCallback(async (nextSession: Session | null) => {
    setSession(nextSession)

    if (!nextSession?.user) {
      const existing = readLocalSession()
      if (existing) {
        setUser(existing)
        setSessionCookie(true)
      } else {
        setUser(null)
        setSessionCookie(false)
      }
      return
    }

    const fallbackUser = mapUser(nextSession)
    setUser(fallbackUser)
    if (fallbackUser) writeLocalSession(fallbackUser)

    try {
      let profile = await getProfile(nextSession.user.id)
      const fallbackName =
        nextSession.user.user_metadata?.full_name ||
        nextSession.user.user_metadata?.name ||
        nextSession.user.email?.split('@')[0] ||
        'HeartTune User'

      if (!profile) {
        profile = await createUserProfile(nextSession.user.id, {
          full_name: fallbackName,
          username: nextSession.user.email?.split('@')[0] || fallbackName,
          avatar_url: buildAvatar(fallbackName),
        })
      }

      if (profile.is_banned) {
        await endSession(BANNED_MESSAGE)
        return
      }

      const profiledUser = mapUser(nextSession, profile.full_name, profile.avatar_url)
      setUser(profiledUser)
      if (profiledUser) writeLocalSession(profiledUser)
    } catch (nextError) {
      setError(getErrorMessage(nextError, 'Unable to load your profile'))
    }
  }, [endSession])

  const refreshUser = useCallback(async () => {
    if (!authAvailable || !isSupabaseConfigured || !supabase) {
      setSession(null)
      setUser(readLocalSession())
      setError(null)
      setLoading(false)
      return
    }

    setLoading(true)
    setError(null)

    try {
      const client = requireSupabase(supabase)
      const currentUser = await getCurrentUser()
      if (!currentUser) {
        setSession(null)
        const local = readLocalSession()
        if (local) {
          setUser(local)
          setSessionCookie(true)
        } else {
          setUser(null)
          setSessionCookie(false)
        }
        return
      }

      const { data, error: sessionError } = await client.auth.getSession()
      if (sessionError) throw sessionError

      if (data.session) {
        const { error: userError } = await client.auth.getUser()
        if (userError) {
          if (isSupabaseNetworkError(userError)) {
            throw userError
          }
          const banned = await isUserBanned(data.session.user.id, data.session.access_token)
          await endSession(banned ? BANNED_MESSAGE : SESSION_ENDED_MESSAGE)
          setLoading(false)
          return
        }
      }

      await hydrateSessionUser(data.session)
    } catch (nextError) {
      if (isSupabaseNetworkError(nextError)) {
        setAuthAvailable(false)
        setError(null)
        const local = readLocalSession()
        setUser(local)
        if (local) setSessionCookie(true)
        return
      }
      const local = readLocalSession()
      if (local) {
        setUser(local)
        setSessionCookie(true)
      } else {
        setError(getErrorMessage(nextError, 'Unable to restore session'))
        setUser(null)
        setSessionCookie(false)
      }
    } finally {
      setLoading(false)
    }
  }, [authAvailable, endSession, hydrateSessionUser])

  useEffect(() => {
    if (!authAvailable || !isSupabaseConfigured || !supabase) {
      setSession(null)
      setUser(readLocalSession())
      setError(null)
      setLoading(false)
      return
    }

    let mounted = true

    const init = async () => {
      try {
        const client = requireSupabase(supabase)
        const { data, error: sessionError } = await client.auth.getSession()
        if (sessionError) throw sessionError
        if (!mounted) return

        if (data.session) {
          const { error: userError } = await client.auth.getUser()
          if (userError) {
            if (isSupabaseNetworkError(userError)) {
              setAuthAvailable(false)
              setError(null)
              const savedUser = readLocalSession()
              setUser(savedUser)
              if (savedUser) setSessionCookie(true)
              return
            }
            const banned = await isUserBanned(data.session.user.id, data.session.access_token)
            await endSession(banned ? BANNED_MESSAGE : SESSION_ENDED_MESSAGE)
            if (mounted) setLoading(false)
            return
          }
          await hydrateSessionUser(data.session)
        } else if (!isOffline()) {
          // No session at all: the saved user must not keep the app open.
          if (readLocalSession()) setError(SESSION_ENDED_MESSAGE)
          writeLocalSession(null)
          setUser(null)
        }
      } catch (nextError) {
        if (mounted) {
          // Supabase refused to renew the session, for example after a ban.
          if (isAuthApiError(nextError) && nextError.status < 500) {
            await endSession(SESSION_ENDED_MESSAGE)
            return
          }
          if (isSupabaseNetworkError(nextError)) {
            setAuthAvailable(false)
            setError(null)
            const savedUser = readLocalSession()
            setUser(savedUser)
            if (savedUser) setSessionCookie(true)
            return
          }
          const savedUser = readLocalSession()
          if (savedUser) {
            setUser(savedUser)
            setSessionCookie(true)
          } else {
            setError(getErrorMessage(nextError, 'Unable to restore session'))
            setUser(null)
            setSessionCookie(false)
          }
        }
      } finally {
        if (mounted) setLoading(false)
      }
    }

    void init()

    const {
      data: { subscription },
    } = requireSupabase(supabase).auth.onAuthStateChange(
      (event: AuthChangeEvent, nextSession: Session | null) => {
        if (event === 'SIGNED_OUT') {
          writeLocalSession(null)
          setSession(null)
          setUser(null)
        } else if (nextSession) {
          void hydrateSessionUser(nextSession)
        }
      }
    )

    return () => {
      mounted = false
      subscription.unsubscribe()
    }
  }, [authAvailable, endSession, hydrateSessionUser])

  useEffect(() => {
    if (!authAvailable || !isSupabaseConfigured || !supabase || !session?.user?.id) return

    const client = requireSupabase(supabase)
    const channel = client.channel(`public:profiles:id=eq.${session.user.id}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${session.user.id}` },
        async (payload) => {
          if (payload.new && payload.new.is_banned) {
            await endSession(BANNED_MESSAGE)
          }
        }
      )
      .subscribe()

    return () => {
      client.removeChannel(channel)
    }
  }, [authAvailable, endSession, session?.user?.id])

  const signUp = useCallback(async (name: string, email: string, password: string) => {
    setLoading(true)
    setError(null)

    if (!isSupabaseConfigured) {
      const localUser = upsertLocalUser(email, name)
      setSession(null)
      setUser(localUser)
      setLoading(false)
      return { error: null }
    }

    try {
      const data = await signUpUser(email, password, name)
      setAuthAvailable(true)

      if (data.user) {
        await createUserProfile(data.user.id, {
          username: email.split('@')[0],
          full_name: name,
          avatar_url: buildAvatar(name),
        })
      }

      await hydrateSessionUser(data.session)

      return {
        error: null,
        needsEmailConfirmation: !data.session,
      }
    } catch (nextError) {
      if (isSupabaseNetworkError(nextError)) {
        setAuthAvailable(false)
        setError(SIGN_IN_UNAVAILABLE_MESSAGE)
        return { error: SIGN_IN_UNAVAILABLE_MESSAGE }
      }
      const message = getErrorMessage(nextError, 'Unable to create account')
      setError(message)
      return { error: message }
    } finally {
      setLoading(false)
    }
  }, [hydrateSessionUser])

  const login = useCallback(async (email: string, password: string) => {
    setLoading(true)
    setError(null)

    if (!isSupabaseConfigured) {
      const localUser = upsertLocalUser(email)
      setSession(null)
      setUser(localUser)
      setLoading(false)
      return { error: null }
    }

    try {
      const data = await loginUser(email, password)
      setAuthAvailable(true)
      await hydrateSessionUser(data.session)
      return { error: null }
    } catch (nextError) {
      if (isSupabaseNetworkError(nextError)) {
        setAuthAvailable(false)
        setError(SIGN_IN_UNAVAILABLE_MESSAGE)
        return { error: SIGN_IN_UNAVAILABLE_MESSAGE }
      }
      const message = getErrorMessage(nextError, 'Unable to sign in')
      setError(message)
      return { error: message }
    } finally {
      setLoading(false)
    }
  }, [hydrateSessionUser])

  const logout = useCallback(async () => {
    setLoading(true)
    setError(null)

    try {
      if (authAvailable && isSupabaseConfigured && supabase) {
        await logoutUser()
      }
      writeLocalSession(null)
      setSession(null)
      setUser(null)
      return true
    } catch (nextError) {
      setError(getErrorMessage(nextError, 'Unable to sign out'))
      return false
    } finally {
      setLoading(false)
    }
  }, [authAvailable])

  const updateAvatar = useCallback(async (avatarUrl: string) => {
    if (!session?.user) {
      if (user) {
        const nextUser = saveUserOnDevice(user, user.name, avatarUrl.trim() || buildAvatar(user.name))
        setUser(nextUser)
        return { error: null }
      }
      return { error: 'Please sign in to update your avatar.' }
    }

    if (!authAvailable) {
      if (user) {
        const nextUser = saveUserOnDevice(user, user.name, avatarUrl.trim() || buildAvatar(user.name))
        setUser(nextUser)
        return { error: null }
      }
      return { error: SUPABASE_UNAVAILABLE_MESSAGE }
    }

    setError(null)

    try {
      const fallbackName =
        user?.name ||
        session.user.user_metadata?.full_name ||
        session.user.user_metadata?.name ||
        session.user.email?.split('@')[0] ||
        'HeartTune User'

      const nextAvatar = avatarUrl.trim()
      const existingProfile = await getProfile(session.user.id)
      const profile = existingProfile
        ? await updateProfile(session.user.id, {
            avatar_url: nextAvatar || null,
          })
        : await createUserProfile(session.user.id, {
            full_name: fallbackName,
            username: session.user.email?.split('@')[0] || fallbackName,
            avatar_url: nextAvatar || buildAvatar(fallbackName),
          })

      setUser(mapUser(session, profile.full_name, profile.avatar_url))
      return { error: null }
    } catch (nextError) {
      if (isSupabaseNetworkError(nextError)) {
        setAuthAvailable(false)
        setError(SUPABASE_UNAVAILABLE_MESSAGE)
        return { error: SUPABASE_UNAVAILABLE_MESSAGE }
      }

      const message = getErrorMessage(nextError, 'Unable to update avatar')
      setError(message)
      return { error: message }
    }
  }, [authAvailable, session, user])

  const updateProfileDetails = useCallback(async ({ name, avatarUrl }: { name: string; avatarUrl?: string }) => {
    if (!session?.user) {
      if (user) {
        const nextUser = saveUserOnDevice(user, name, avatarUrl || user.avatar)
        setUser(nextUser)
        return { error: null }
      }
      return { error: 'Please sign in to update your profile.' }
    }

    if (!authAvailable) {
      if (user) {
        const nextUser = saveUserOnDevice(user, name, avatarUrl || user.avatar)
        setUser(nextUser)
        return { error: null }
      }
      return { error: SUPABASE_UNAVAILABLE_MESSAGE }
    }

    const trimmedName = name.trim()
    if (!trimmedName) {
      return { error: 'Please enter your name.' }
    }

    setError(null)

    try {
      const emailPrefix = session.user.email?.split('@')[0] || trimmedName
      const existingProfile = await getProfile(session.user.id)
      const shouldRefreshGeneratedAvatar =
        existingProfile?.avatar_url?.includes('api.dicebear.com') ||
        (!existingProfile?.avatar_url && !avatarUrl)
      const nextAvatar =
        avatarUrl?.trim() ||
        (shouldRefreshGeneratedAvatar ? buildAvatar(trimmedName) : existingProfile?.avatar_url || buildAvatar(trimmedName))

      const profile = existingProfile
        ? await updateProfile(session.user.id, {
            full_name: trimmedName,
            username: emailPrefix,
            avatar_url: nextAvatar,
          })
        : await createUserProfile(session.user.id, {
            full_name: trimmedName,
            username: emailPrefix,
            avatar_url: nextAvatar,
          })

      setUser(mapUser(session, profile.full_name, profile.avatar_url))
      return { error: null }
    } catch (nextError) {
      if (isSupabaseNetworkError(nextError)) {
        setAuthAvailable(false)
        setSession(null)
        if (user) setUser(saveUserOnDevice(user, trimmedName, avatarUrl || user.avatar))
        setError(null)
        return { error: null }
      }

      const message = getErrorMessage(nextError, 'Unable to update profile')
      setError(message)
      return { error: message }
    }
  }, [authAvailable, session, user])

  const value = useMemo(
    () => ({
      user,
      loading,
      error,
      isAuthenticated: !!user,
      authAvailable,
      signUp,
      login,
      logout,
      refreshUser,
      updateAvatar,
      updateProfileDetails,
    }),
    [authAvailable, error, loading, logout, refreshUser, signUp, login, updateAvatar, updateProfileDetails, user]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuthContext() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
