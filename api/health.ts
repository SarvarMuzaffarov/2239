export default function handler(_req: any, res: any) {
  res.status(200).json({
    status: 'ok',
    platform: 'vercel',
    time: new Date().toISOString(),
    googleDriveConfigured: Boolean((process.env.GOOGLE_DRIVE_SCRIPT_URL || '').trim()),
  });
}
