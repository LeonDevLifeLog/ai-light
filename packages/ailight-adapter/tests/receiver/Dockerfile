# Only a new, allowlisted temporary directory is sent as the build context.
FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
RUN apt-get -o Acquire::Retries=2 update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    dbus-x11 fonts-dejavu-core libayatana-appindicator3-1 libgtk-3-0 \
    libwebkit2gtk-4.1-0 python3 xauth xdg-utils xvfb \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /probe
COPY ai-light.deb old.tgz candidate.tgz npm.tgz run.py ./
RUN dpkg-deb -x ai-light.deb /opt/desktop \
 && mkdir /opt/npm && tar -xzf npm.tgz -C /opt/npm --strip-components=1
USER node
ENV HOME=/tmp LANG=C.UTF-8 GDK_BACKEND=x11 LIBGL_ALWAYS_SOFTWARE=1
ENTRYPOINT ["xvfb-run", "-a", "dbus-run-session", "--", "python3", "-B", "-u", "/probe/run.py", "--inside"]
