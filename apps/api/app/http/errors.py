from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from app.errors import Conflict, InvalidInput, NotFound


def _detail_response(status_code: int):
    async def handle(request: Request, error: Exception) -> JSONResponse:
        return JSONResponse({"detail": str(error)}, status_code=status_code)

    return handle


def register_application_errors(app: FastAPI) -> None:
    app.add_exception_handler(NotFound, _detail_response(404))
    app.add_exception_handler(Conflict, _detail_response(409))
    app.add_exception_handler(InvalidInput, _detail_response(422))
