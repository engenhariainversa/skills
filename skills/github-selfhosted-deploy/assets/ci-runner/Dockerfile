# Imagem oficial do runner (Ubuntu, já com a CLI do Docker). Fixe a versão (e o digest) e
# acrescente aqui o que os jobs precisam; o plugin compose vem à parte.
FROM ghcr.io/actions/actions-runner:latest

USER root
ARG COMPOSE_VERSION=v2.39.1
RUN mkdir -p /usr/local/lib/docker/cli-plugins \
  && curl -fsSL -o /usr/local/lib/docker/cli-plugins/docker-compose \
    "https://github.com/docker/compose/releases/download/${COMPOSE_VERSION}/docker-compose-linux-x86_64" \
  && chmod +x /usr/local/lib/docker/cli-plugins/docker-compose

COPY entrypoint.sh /usr/local/bin/ci-runner
RUN chmod +x /usr/local/bin/ci-runner \
  && mkdir -p /runner-state /home/runner/_work \
  && chown runner:runner /runner-state /home/runner/_work

USER runner
ENTRYPOINT ["/usr/local/bin/ci-runner"]
