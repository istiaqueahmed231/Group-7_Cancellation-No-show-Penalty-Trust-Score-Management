export async function apiRequest(url, options = {}) {
    const config = {
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        ...options,
    };

    if (config.body && typeof config.body !== 'string') {
        config.body = JSON.stringify(config.body);
    }

    const res = await fetch(url, config);
    const rawText = await res.text();

    let data;
    try {
        data = JSON.parse(rawText);
    } catch {
        throw new Error(`Unexpected server response (${res.status})`);
    }

    if (!res.ok || !data.success) {
        const err = new Error(data.message || 'Request failed');
        err.status = res.status;
        throw err;
    }

    return data;
}