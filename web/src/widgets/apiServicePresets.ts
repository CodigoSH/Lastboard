/**
 * The API widget once offered ready-made settings per service, and a widget
 * made with one still says which in "preset". For a service that has a widget
 * of its own, such a widget is offered the trade.
 */
export const SERVICE_PRESETS: Record<string, { service: string; name: string }> = {
    adguard: { service: 'adguard', name: 'AdGuard Home' },
};
