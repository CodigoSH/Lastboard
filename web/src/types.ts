/**
 * Core Types for Lastboard
 * These interfaces mirror the Go backend structures and API responses.
 */

export interface UserPreferences {
    accent_color: string;
    language: string;
    theme?: string; // 'light' | 'dark' | 'system'
    // Client-only preferences (synced if backend supports)
    grid_columns?: number; // Replaces fixed widget width
    avatar_url?: string;
    project_name?: string;
    project_logo?: string;
    beta_updates?: boolean;
    widget_min_width?: number;
    unit_system?: string; // 'metric' | 'imperial'
    dashboard_background?: string;
}

export interface User {
    id?: number;
    username: string;
    initials: string;
    role: string;
    avatar_url: string;
    accent_color: string;
    language: string;
    theme?: string; // Sync with backend response
    grid_columns?: number;
    project_name?: string;
    project_logo?: string;
    beta_updates?: boolean;
    is_admin?: boolean;
    /** The tag the administrator gave the account; empty means "show the role". */
    label?: string;
    /** In the user list: the permission profile, and the permissions themselves. */
    profile?: string;
    grants?: Record<string, boolean | number>;
    /** What this account may do; absent when the server does not say (demo). */
    access?: { profile: string; can: Record<string, boolean> };
    unit_system?: string;
    dashboard_background?: string;
    /** In the user list (administrator): whether the account has a second step. */
    two_factor?: boolean;
    preferences?: UserPreferences; // Derived on client
}

export interface GridItem {
    id: number;
    parent_id?: number;
    dashboard_id?: number;
    type: string; // 'container' | 'widget' | 'bookmark'
    x: number;
    y: number;
    w: number;
    h: number;
    url?: string; // Added for widget compatibility
    content: any; // JSON string or object depending on context
    mobile_order?: number | null;
    status?: 'up' | 'down' | 'pending';
    created_at?: string;
}

export interface MessageResponse {
    message: string;
    session_invalidated?: boolean;
}

declare global {
    interface Window {
        LASTBOARD_CONFIG?: {
            API_BASE_URL: string;
            demo_mode?: boolean;
        };
        notifier?: any;
        demoService?: any;
    }
    /** Build timestamp injected by web/build.ts. Used to cache-bust assets fetched at runtime. */
    const __BUILD_STAMP__: string;
}

export interface Dashboard {
    id: number;
    name: string;
    position: number;
    is_default: boolean;
    created_at?: string;
    /** Who it belongs to, when somebody else shared it: it can only be looked at. */
    shared_by?: string;
    /** How many columns its owner's boards have. */
    columns?: number;
    /** The names of who sees it, for its owner. */
    shared_with?: string[];
}
