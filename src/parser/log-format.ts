/**
 * nginx "combined" plus two fields that text-line.ts knows. $msec is when the line was
 * written, in milliseconds. Minus $request_time it gives the arrival, which is what limit_req saw.
 */
export const NGINX_LOG_FORMAT = `log_format before429 '$remote_addr - $remote_user [$time_local] "$request" '
                     '$status $body_bytes_sent "$http_referer" "$http_user_agent" '
                     'msec=$msec request_time=$request_time';`;

/** The same as one JSON object per line, with every field that json-line.ts reads. */
export const NGINX_JSON_FORMAT = `log_format before429_json escape=json '{'
    '"remote_addr":"$remote_addr","time_iso8601":"$time_iso8601",'
    '"msec":$msec,"request_time":$request_time,'
    '"request":"$request","status":"$status",'
    '"http_user_agent":"$http_user_agent",'
    '"http_x_forwarded_for":"$http_x_forwarded_for"}';`;
