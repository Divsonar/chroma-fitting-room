"""Deploy CHROMA to a verified existing Google Cloud project. Run from the repo root."""

import argparse
import json
import subprocess
from pathlib import Path


def deploy(args):
    cli = [args.gcloud, "--project", args.project, "--quiet"]
    project = json.loads(subprocess.check_output(
        [*cli, "projects", "describe", args.project, "--format=json"], text=True
    ))
    if str(project["projectNumber"]) != args.project_number or project["lifecycleState"] != "ACTIVE":
        raise SystemExit("The project number or active state did not match. Deployment stopped.")
    if not Path("frontend/bun.lock").is_file():
        raise SystemExit("Run this script from the repository root with frontend/bun.lock present.")
    runtime = f"chroma-runtime@{args.project}.iam.gserviceaccount.com"
    builder = f"projects/{args.project}/serviceAccounts/chroma-build@{args.project}.iam.gserviceaccount.com"
    config = ["GEMINI_PROVIDER=" + args.provider, "MAX_LIVE_SESSIONS=3",
              "LIVE_SESSION_SECONDS=480", "LIVE_STARTS_PER_10_MINUTES=12"]
    secrets = []
    if args.provider == "developer":
        if not args.secret:
            raise SystemExit("Supply --secret with the Secret Manager name and version.")
        secrets.append("GEMINI_API_KEY=" + args.secret)
    else:
        config.extend(["GOOGLE_CLOUD_PROJECT=" + args.project, "GOOGLE_CLOUD_LOCATION=" + args.location])
    if args.decisions_secret:
        config.append("CHROMA_ENABLE_DECISIONS=true")
        secrets.append("GEMINI_DECISIONS_API_KEY=" + args.decisions_secret)
    else:
        config.append("CHROMA_ENABLE_DECISIONS=false")
    subprocess.run([
        *cli, "run", "deploy", "chroma-fitting-room", "--source=.", "--region", args.region,
        "--service-account", runtime, "--build-service-account", builder,
        "--min=0", "--max=1", "--concurrency=8", "--timeout=600", "--memory=512Mi", "--cpu=1",
        "--no-invoker-iam-check", "--labels=app=chroma", "--set-env-vars", ",".join(config),
        *(["--set-secrets", ",".join(secrets)] if secrets else ["--clear-secrets"]),
    ], check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True)
    parser.add_argument("--project-number", required=True)
    parser.add_argument("--provider", choices=["developer", "vertex"], default="developer")
    parser.add_argument("--region", default="asia-southeast1")
    parser.add_argument("--location", default="us-central1", help="Vertex model endpoint location")
    parser.add_argument("--secret", help="Secret Manager name:version for native Gemini Live")
    parser.add_argument("--decisions-secret", help="Secret Manager name:version for verified Decisions access")
    parser.add_argument("--gcloud", default="gcloud")
    deploy(parser.parse_args())
