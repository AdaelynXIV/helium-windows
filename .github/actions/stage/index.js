const core = require('@actions/core');
const io = require('@actions/io');
const exec = require('@actions/exec');
const {DefaultArtifactClient} = require('@actions/artifact');
const glob = require('@actions/glob');

const path = require('path');
const os = require('os');

const BUILD_DIR = 'D:\\helium-windows\\build';

// Finds the newest build tree saved by an earlier run: the cache saved after
// a finished build, or a stage artifact of an unfinished one.
async function findBuildCache(token, names) {
    let newest = null;
    for (const name of names) {
        const url = `https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}` +
            `/actions/artifacts?name=${name}&per_page=10`;
        const response = await fetch(url, {headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
        }});
        if (!response.ok) {
            console.log(`Listing ${name} artifacts failed: ${response.status}`);
            continue;
        }
        const {artifacts} = await response.json();
        for (const candidate of artifacts) {
            if (candidate.expired || !candidate.workflow_run ||
                String(candidate.workflow_run.id) === process.env.GITHUB_RUN_ID)
                continue;
            if (!newest || new Date(candidate.created_at) > new Date(newest.created_at))
                newest = candidate;
            break;
        }
    }
    return newest;
}

async function downloadBuildTree(artifact, id, options) {
    await artifact.downloadArtifact(id, {path: BUILD_DIR, ...options});
    await exec.exec('7z', ['x', `${BUILD_DIR}\\artifacts.zip`, `-o${BUILD_DIR}`, '-y']);
    await io.rmRF(`${BUILD_DIR}\\artifacts.zip`);
}

async function run() {
    const started_at = Number(process.env.HELIUM_JOB_STARTED_AT) || Math.floor(Date.now() / 1000);

    process.on('SIGINT', function() {
    })
    const from_artifact = core.getBooleanInput('from_artifact', {required: true});
    const upload_final = core.getBooleanInput('upload_final', {required: false});

    const arm = core.getBooleanInput('arm', {required: false})
    console.log(`artifact: ${from_artifact}, upload_final: ${upload_final}`);

    const artifact = new DefaultArtifactClient();
    const artifactName = arm ? 'build-artifact-arm64' : 'build-artifact-x86_64';
    const cacheName = arm ? 'build-cache-arm64' : 'build-cache-x86_64';
    const cacheToken = process.env.HELIUM_CACHE_TOKEN;
    let fromCache = false;

    if (from_artifact && !upload_final) {
        const artifactInfo = await artifact.getArtifact(artifactName);
        await downloadBuildTree(artifact, artifactInfo.artifact.id, {});
    } else if (!upload_final && cacheToken) {
        // Start from an earlier run's build so only what changed is rebuilt.
        // If anything goes wrong, build from scratch instead.
        try {
            const cache = await findBuildCache(cacheToken, [cacheName, artifactName]);
            if (cache) {
                console.log(`Starting from ${cache.name} of run ${cache.workflow_run.id}`);
                const [repositoryOwner, repositoryName] =
                    process.env.GITHUB_REPOSITORY.split('/');
                await downloadBuildTree(artifact, cache.id, {findBy: {
                    token: cacheToken,
                    workflowRunId: cache.workflow_run.id,
                    repositoryOwner,
                    repositoryName,
                }});
                fromCache = true;
            } else {
                console.log('No earlier build found; building from scratch');
            }
        } catch (e) {
            console.log(`Could not use an earlier build, building from scratch: ${e}`);
            await io.rmRF(BUILD_DIR);
        }
    }

    const args = ['build.py', '--ci', String(started_at)]
    if (fromCache)
        args.push('--refresh-source');
    if (process.env.HELIUM_BUILD_JOBS) {
        args.push('-j', process.env.HELIUM_BUILD_JOBS);
    } else if (process.env.RUNNER_ENVIRONMENT === 'github-hosted') {
        const jobs = Math.max(1, Math.min(os.availableParallelism(),
            Math.floor(os.freemem() / (3 * 1024 ** 3))));
        args.push('-j', String(jobs));
    }

    if (arm)
        args.push('--arm')

    if (upload_final) {
        const finalDirectory = core.getInput('final_directory', {required: true});
        const globber = await glob.create(path.join(finalDirectory, 'helium*'),
            {matchDirectories: false});
        let packageList = await globber.glob();
        const finalArtifactName = arm ? 'helium-arm64' : 'helium-x86_64';
        const maxUploadAttempts = 5;
        for (let attempt = 1; attempt <= maxUploadAttempts; ++attempt) {
            try {
                await artifact.deleteArtifact(finalArtifactName);
            } catch (e) {
                // ignored
            }
            try {
                await artifact.uploadArtifact(finalArtifactName, packageList,
                    finalDirectory, { retentionDays: 4, compressionLevel: 0 });
                break;
            } catch (e) {
                console.error(`Upload artifact failed: ${e}`);
                if (attempt === maxUploadAttempts) throw e;
                // Wait 10 seconds between the attempts
                await new Promise(r => setTimeout(r, 10000));
            }
        }

        const { exitCode, stdout } = await exec.getExecOutput('python', [
            'helium-chromium\\utils\\helium_version.py',
            '--print',
            '--tree', 'helium-chromium',
            '--platform-tree', '.'
        ]);

        if (exitCode !== 0) throw `failed getting version: ${exitCode}`;
        core.setOutput('version', stdout.trim());
        core.setOutput('finished', true);
        return;
    }

    await exec.exec('python', ['-m', 'pip', 'install', 'requests', 'Pillow'], {
        cwd: 'D:\\helium-windows',
        ignoreReturnCode: true
    });
    const retCode = await exec.exec('python', args, {
        cwd: 'D:\\helium-windows',
        ignoreReturnCode: true
    });

    if (retCode > 0 && retCode !== 42) {
        throw `Unexpected return code: ${retCode}`
    }

    core.setOutput('finished', retCode === 0);

    const package_here = retCode === 0 && core.getBooleanInput('package_here') &&
        Date.now() / 1000 - started_at < 5 * 60 * 60;
    core.setOutput('package_here', package_here);

    // Keep the finished build so the next run only rebuilds what changed.
    // Failing to save it only makes the next build slower.
    if (package_here && cacheToken &&
        Date.now() / 1000 - started_at < 5 * 60 * 60 - 30 * 60) {
        try {
            await exec.exec('7z', ['a', '-tzip', 'D:\\helium-windows\\artifacts.zip',
                `${BUILD_DIR}\\src`, '-mx=3', '-mtc=on'], {ignoreReturnCode: true});
            await artifact.uploadArtifact(cacheName, ['D:\\helium-windows\\artifacts.zip'],
                'D:\\helium-windows', { retentionDays: 30, compressionLevel: 0 });
            await io.rmRF('D:\\helium-windows\\artifacts.zip');
        } catch (e) {
            console.error(`Saving the build cache failed: ${e}`);
        }
    }

    if (!package_here && core.getBooleanInput('save_artifact')) {
        await exec.exec('7z', ['a', '-tzip', 'D:\\helium-windows\\artifacts.zip',
            'D:\\helium-windows\\build\\src', '-mx=3', '-mtc=on'], {ignoreReturnCode: true});
        for (let i = 0; i < 5; ++i) {
            try {
                await artifact.deleteArtifact(artifactName);
            } catch (e) {
                // ignored
            }
            try {
                await artifact.uploadArtifact(artifactName, ['D:\\helium-windows\\artifacts.zip'],
                    'D:\\helium-windows', { retentionDays: 4, compressionLevel: 0 });
                break;
            } catch (e) {
                console.error(`Upload artifact failed: ${e}`);
                // Wait 10 seconds between the attempts
                await new Promise(r => setTimeout(r, 10000));
            }
        }
    }
}

run().catch(err => core.setFailed(err.message));
