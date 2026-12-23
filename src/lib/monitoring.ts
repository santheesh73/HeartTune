export type SecurityEventType =
  | 'login_success'
  | 'login_failure'
  | 'signup'
  | 'password_reset'
  | 'email_verification'
  | 'download_activity'
  | 'playlist_modification'
  | 'profile_update'
  | 'api_failure'
  | 'playback_failure'
  | 'search_failure'

export interface AuditLogInput {
  action: string
  [key: string]: unknown
}

import * as Sentry from '@sentry/nextjs'

export async function captureAppError(error: unknown, context: Record<string, unknown> = {}) {
  try {
    Sentry.captureException(error, { extra: context })
  } catch {
    // Ignore errors from Sentry itself
  }
}

export async function auditLog(eventType: SecurityEventType, input: AuditLogInput) {
  try {
    const { supabase } = await import('./supabase')
    if (!supabase) return

    // There is no session after a failed sign-in. The database records who and from where.
    if (eventType === 'login_failure') {
      await supabase.rpc('log_failed_login', { p_email: String(input.email ?? '') })
      return
    }

    // Audit logging is best-effort and must not turn every anonymous API error
    // into a second network failure. getSession() reads the persisted session;
    // getUser() always contacts Supabase, even when nobody is signed in.
    const {
      data: { session },
    } = await supabase.auth.getSession()
    if (!session?.user) return

    if (!input || typeof input.action !== 'string' || !input.action.trim()) {
      return
    }

    const action = input.action.trim()

    const logEntry = {
      user_id: session.user.id,
      event_type: eventType,
      action,
    }

    const { error } = await supabase.from('security_logs').insert(logEntry)

    if (error) {
      if (error.code !== 'PGRST204' && !error.message?.includes('schema cache')) {
        console.warn('Supabase Error (auditLog)', {
          code: error.code,
          message: error.message,
          details: error.details,
          hint: error.hint,
        })
        await captureAppError(error, { eventType, action, metadata: input })
      }
    }
  } catch {
    // Monitoring is best-effort and must never throw or flood the console
  }
}
