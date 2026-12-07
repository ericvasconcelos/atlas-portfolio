"""Application failures shared by HTTP and worker entry points."""


class NotFound(Exception):
    pass


class Conflict(Exception):
    pass


class InvalidInput(ValueError):
    pass
