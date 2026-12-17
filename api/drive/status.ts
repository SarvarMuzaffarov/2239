export default function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    return typeof res.status === 'function' ? res.status(200).end() : res.end();
  }

  const configured = Boolean((process.env.GOOGLE_DRIVE_SCRIPT_URL || '').trim());
  return res.status(200).json({
    ok: true,
    configured,
  });
}
