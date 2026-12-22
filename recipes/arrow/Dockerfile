# docker build -f recipes/arrow/Dockerfile -t redeye-arrow recipes
FROM python:3.12-slim@sha256:d348349087e79cfc52b4a3eda389c62ff9cee8f71f01cafb9e0f4e3e7eb70c14

# On Linux the checkout belongs to whoever runs Redeye, so build with --build-arg UID=$(id -u) there.
ARG UID=1000
RUN useradd --uid "$UID" --create-home --shell /usr/sbin/nologin redeye

COPY arrow/requirements.txt /opt/redeye/requirements.txt
RUN pip install --no-cache-dir --disable-pip-version-check -r /opt/redeye/requirements.txt

# All of this belongs to root, so the pull request's code cannot change it.
COPY checks.py arrow/checks.json arrow/isort.cfg /opt/redeye/
RUN touch /opt/redeye/no-options.toml && chmod -R a+rX,go-w /opt/redeye

ENV PYTHONDONTWRITEBYTECODE=1
USER redeye
WORKDIR /deps/work
