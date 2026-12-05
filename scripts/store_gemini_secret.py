"""Copy an existing restricted project key directly into a new Secret Manager secret."""

import argparse
import os
import subprocess


def store(args):
    env = {**os.environ, "CLOUDSDK_CORE_DISABLE_FILE_LOGGING": "True"}
    flags = ["--project", args.project, "--quiet", "--verbosity=error"]
    if args.create_for:
        result = subprocess.run([
            args.gcloud, "services", "api-keys", "create", "--key-id", args.key_id,
            "--display-name=CHROMA Gemini", "--service-account", args.create_for,
            "--api-target=service=generativelanguage.googleapis.com", *flags,
        ], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, env=env)
        if result.returncode:
            raise SystemExit("Gemini authorization key creation failed. Check IAM and the key name.")
    # The secret is passed as stdin. It never appears in argv, logs, or a file.
    key = subprocess.check_output(
        [args.gcloud, "services", "api-keys", "get-key-string", args.key_id, "--format=value(keyString)", *flags],
        env=env,
    ).strip()
    if not key:
        raise SystemExit("The project key is empty.")
    subprocess.run([
        args.gcloud, "secrets", "create", args.secret, "--replication-policy=automatic",
        "--data-file=-", "--labels=app=chroma", *flags,
    ], input=key, check=True, env=env)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--gcloud", default="gcloud")
    parser.add_argument("--project", required=True)
    parser.add_argument("--key-id", default="chroma-gemini-live")
    parser.add_argument("--create-for", help="Create a new restricted key for this role-free service account")
    parser.add_argument("--secret", default="chroma-gemini-live")
    store(parser.parse_args())
