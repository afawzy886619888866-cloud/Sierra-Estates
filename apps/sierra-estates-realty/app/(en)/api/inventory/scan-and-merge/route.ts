import { NextRequest, NextResponse } from 'next/server';
import { spawn } from 'child_process';
import path from 'path';
import fs from 'fs';
import { requireStaffOrServiceKey } from '@/lib/server/route-guard';
import { verifyRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { hostFileUnavailable } from '@/lib/server/host-files';

export const dynamic = 'force-dynamic';
export const maxDuration = 300; // 5 min timeout for heavy inventory processing

export async function POST(req: NextRequest): Promise<NextResponse> {
  const __auth = await verifyRequest(req as import('next/server').NextRequest);
  if (!__auth.authenticated) return unauthorizedResponse();
  try {

  const denied = await requireStaffOrServiceKey(req);
  if (denied) return denied;
    const body = await req.json().catch(() => ({}));
    // §21 no-fabrication: a server route must not silently fall back to a
    // developer's local machine path ('I:\supabase\Sheets') — the scan
    // directory is an explicit operational parameter.
    const targetDir =
      typeof body.targetDir === 'string' ? body.targetDir.trim() : '';
    if (!targetDir) {
      return NextResponse.json(
        {
          success: false,
          message:
            'targetDir is required — refusing to default to a local machine path',
        },
        { status: 400 }
      );
    }

    const rootDir = path.resolve(process.cwd(), '..', '..');
    const scriptPath = path.resolve(rootDir, 'scripts', 'scan-and-merge-inventory.py');

    if (!fs.existsSync(scriptPath)) {
      // The scanner is a Python script on the operator's disk, and the route
      // spawns `python` to run it. Neither exists on the deployed Worker.
      return hostFileUnavailable({
        route: '/api/inventory/scan-and-merge',
        reads: 'the inventory scanner script and runs it with a local python',
        path: scriptPath,
        realFix:
          'move the merge into a server route that reads the workbooks from storage (Supabase Storage or KV) and does the merge in TypeScript; spawning a local script cannot work on the Worker',
      });
    }

    const startTime = Date.now();

    return new Promise((resolve) => {
      const pyProcess = spawn('python', [scriptPath, targetDir], {
        cwd: rootDir,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      });

      let stdout = '';
      let stderr = '';

      pyProcess.stdout.on('data', (data) => {
        stdout += data.toString();
      });

      pyProcess.stderr.on('data', (data) => {
        stderr += data.toString();
      });

      pyProcess.on('close', (code) => {
        const durationSeconds = Math.round((Date.now() - startTime) / 1000);

        if (code !== 0) {
          resolve(
            NextResponse.json(
              {
                success: false,
                message: `Scanner failed with exit code ${code}`,
                error: stderr || stdout,
                durationSeconds,
              },
              { status: 500 }
            )
          );
          return;
        }

        // Parse stats from stdout
        const totalMatch = stdout.match(/Total records read:\s*([\d,]+)/);
        const dupMatch = stdout.match(/Duplicates resolved:\s*([\d,]+)/);
        const uniqueMatch = stdout.match(/Unique inventory units:\s*([\d,]+)/);
        const photosMatch = stdout.match(/Units with photos:\s*([\d,]+)/);
        const noPhotosMatch = stdout.match(/Units without photos:\s*([\d,]+)/);

        const parseNum = (m: RegExpMatchArray | null) => (m ? parseInt(m[1].replace(/,/g, ''), 10) : 0);

        const stats = {
          totalExtracted: parseNum(totalMatch),
          duplicatesRemoved: parseNum(dupMatch),
          uniqueListings: parseNum(uniqueMatch),
          withPhotos: parseNum(photosMatch),
          withoutPhotos: parseNum(noPhotosMatch),
        };

        const masterExcel = path.join(targetDir, 'Final_RealEstate_Master_Unified.xlsx');
        const airtableCsv = path.join(targetDir, 'Unified_Airtable_Inventory.csv');

        resolve(
          NextResponse.json({
            success: true,
            message: 'Local inventory scanned, deduplicated, and merged successfully.',
            targetDir,
            stats,
            outputFiles: {
              masterExcel: fs.existsSync(masterExcel) ? masterExcel : undefined,
              airtableCsv: fs.existsSync(airtableCsv) ? airtableCsv : undefined,
            },
            durationSeconds,
          })
        );
      });

      pyProcess.on('error', (err) => {
        resolve(
          NextResponse.json(
            {
              success: false,
              message: `Failed to spawn scanner process: ${err.message}`,
              durationSeconds: Math.round((Date.now() - startTime) / 1000),
            },
            { status: 500 }
          )
        );
      });
    });
  } catch (err: any) {
    return NextResponse.json(
      {
        success: false,
        message: err.message || 'Internal server error',
      },
      { status: 500 }
    );
  }
}

export async function GET(req: Request): Promise<NextResponse> {
  const denied = await requireStaffOrServiceKey(req);
  if (denied) return denied;

  const targetDir = 'I:\\supabase\\Sheets';
  const masterExcel = path.join(targetDir, 'Final_RealEstate_Master_Unified.xlsx');
  const airtableCsv = path.join(targetDir, 'Unified_Airtable_Inventory.csv');

  const exists = fs.existsSync(targetDir);
  const excelExists = fs.existsSync(masterExcel);
  const csvExists = fs.existsSync(airtableCsv);

  if (!exists) {
    // A probe that answers `pathAccessible: false` reads as "the folder is
    // empty". On the Worker there is no such folder at all, and no local
    // Python either, so the scanner cannot run here.
    return hostFileUnavailable({
      route: '/api/inventory/scan-and-merge',
      reads: `the workbook folder ${targetDir}`,
      path: targetDir,
      realFix:
        'upload the workbooks to storage (Supabase Storage or KV) and merge them in TypeScript in a server route; a Windows folder path and a local python cannot exist on the Worker',
    });
  }

  let excelStat = null;
  if (excelExists) {
    const s = fs.statSync(masterExcel);
    excelStat = {
      sizeBytes: s.size,
      sizeMb: (s.size / (1024 * 1024)).toFixed(2),
      lastModified: s.mtime.toISOString(),
    };
  }

  return NextResponse.json({
    configuredPath: targetDir,
    pathAccessible: exists,
    masterExcelGenerated: excelExists,
    airtableCsvGenerated: csvExists,
    excelStat,
  });
}
